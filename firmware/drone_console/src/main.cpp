// Receive-only drone console firmware: entry point and command dispatch.
// Core 0 runs the Wi-Fi promiscuous sniffer; core 1 runs the nRF24 receive task.
// The main loop reads host config commands, drains the small-message queue to
// Serial, then sends any staged video. There is no transmit path to the drone:
// no STA association, no UDP sockets, no nRF24 TX, no drone command opcodes.
#include <Arduino.h>
#if __has_include(<esp_mac.h>)
#include <esp_mac.h>   // esp_read_mac moved here in Arduino-ESP32 3.x
#endif
#include "proto.h"
#include "link.h"
#include "wifi.h"
#include "nrf.h"

#define FW_VERSION "drone_console 1.3.0 (rx-only)"

// Console PCB: U3 (pcb_scan) sends SCAN/LOG frames to U2 on IO33 at 1 Mbaud.
#define UPLINK_BAUD 1000000
#define UPLINK_RX_PIN 33
#define UPLINK_TX_PIN 32               // wired to U3 IO32, unused
#define SCAN_ALIVE_MS 3000

static Link hlink;
static Nrf nrf;
static proto_deframer_t rx;
static uint32_t t0_ms;

#ifdef SCAN_UPLINK
static proto_deframer_t up_rx;
static volatile uint32_t last_scan_ms = 0;
static bool scan_heard = false;
bool scan_alive() { return scan_heard && millis() - last_scan_ms < SCAN_ALIVE_MS; }

// Relay U3's frames to the host and let the selection see each scan report.
static void pump_uplink()
{
    // Block reads with a time cap, so a flooded line (U3 rebooting, noise) can't keep
    // loop() from draining the host queue (byte-at-a-time reads stall at 1 Mbaud).
    static uint8_t blk[256];
    uint32_t t_in = millis();
    int n;
    while (millis() - t_in < 5 && (n = Serial2.read(blk, sizeof(blk))) > 0)
    for (int k = 0; k < n; k++) {
        proto_msg_t m;
        if (!proto_feed(&up_rx, blk[k], &m))
            continue;
        last_scan_ms = millis();
        scan_heard = true;
        if (m.type == PROTO_SCAN && m.pn >= 14) {
            hlink.send(PROTO_SCAN, m.pl, m.pn);
            wifi::on_scan(m.pl, m.pl[6], (m.pl[12] & 0x02) != 0);
        } else if (m.type == PROTO_LOG) {
            hlink.send(PROTO_LOG, m.pl, m.pn);
        }
    }
}
#else
bool scan_alive() { return false; }
#endif

static void send_hello()
{
    uint8_t caps = (nrf.chipOk() ? 0x05 : 0x00) | (scan_alive() ? 0x02 : 0x00);
    uint8_t mac[6];
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    const char *fw = FW_VERSION;
    uint8_t p[9 + 40];
    p[0] = 2;                          // proto version
    p[1] = caps;
    memcpy(p + 2, mac, 6);
    int n = (int)strlen(fw);
    if (n > 40) n = 40;
    p[8] = (uint8_t)n;
    memcpy(p + 9, fw, n);
    hlink.send(PROTO_HELLO_REPLY, p, 9 + n);
}

static void handle_command(const proto_msg_t &m)
{
    switch (m.type) {
    case PROTO_HELLO:
        send_hello();
        hlink.ack(m.type, m.seq, PROTO_ACK_OK);
        break;
    case PROTO_SET_CHANNEL:
        if (m.pn >= 1 && m.pl[0] <= 13) {
            wifi::set_channel(m.pl[0]);
            hlink.ack(m.type, m.seq, PROTO_ACK_OK);
        } else {
            hlink.ack(m.type, m.seq, PROTO_ACK_BADARG);
        }
        break;
    case PROTO_SNAPS:
        wifi::set_snaps(m.pn >= 1 && m.pl[0]);
        hlink.ack(m.type, m.seq, PROTO_ACK_OK);
        break;
    case PROTO_CLEAR_LABELS:
        wifi::clear_labels();
        hlink.ack(m.type, m.seq, PROTO_ACK_OK);
        break;
    case PROTO_NRF_MODE:
    case PROTO_SELECT_CONTROLLER:
        nrf.command(m);
        break;
    case PROTO_SELECT_SOURCE:
        if (m.pn >= 7) {
            wifi::select(m.pl, m.pl[6]);
            hlink.ack(m.type, m.seq, PROTO_ACK_OK);
        } else {
            hlink.ack(m.type, m.seq, PROTO_ACK_BADARG);
        }
        break;
    case PROTO_SELFTEST:
        wifi::selftest(m.pn >= 1 ? m.pl[0] : 44);
        hlink.ack(m.type, m.seq, PROTO_ACK_OK);
        break;
    default:
        // Any other id (incl. the reserved transmit opcodes) is refused: this build
        // never transmits, so there is nothing to do.
        hlink.ack(m.type, m.seq, PROTO_ACK_REFUSED);
        break;
    }
}

void setup()
{
    hlink.begin();
    delay(200);
    nrf.begin(&hlink);              // starts the core-1 receive task
    wifi::begin(&hlink);            // starts promiscuous mode on core 0
    proto_deframer_init(&rx);
#ifdef SCAN_UPLINK
    proto_deframer_init(&up_rx);
    Serial2.setRxBufferSize(4096);
    Serial2.begin(UPLINK_BAUD, SERIAL_8N1, UPLINK_RX_PIN, UPLINK_TX_PIN);
#endif
    t0_ms = millis();
    hlink.log(0, "ready: " FW_VERSION);
    send_hello();
}

void loop()
{
    static uint32_t pass_ms = 0;
    uint32_t t_pass = millis();
    if (pass_ms && t_pass - pass_ms > wifi::loop_max_ms)
        wifi::loop_max_ms = t_pass - pass_ms;
    pass_ms = t_pass;
    // 1. Read and dispatch host commands.
    while (Serial.available()) {
        proto_msg_t m;
        if (proto_feed(&rx, (uint8_t)Serial.read(), &m))
            handle_command(m);
    }
#ifdef SCAN_UPLINK
    pump_uplink();
#endif
    // 2. Drain small messages (stats/nRF/Wi-Fi/acks), then stage/send video last.
    hlink.pump();
    wifi::loop(&hlink);

    // 3. Once per second, emit STATS + SOURCE.
    static uint32_t last_stats = 0;
    uint32_t now = millis();
    if (now - last_stats >= 1000) {
        last_stats = now;
        wifi::second(&hlink, &nrf, t0_ms);
    }
    delay(2);
}
