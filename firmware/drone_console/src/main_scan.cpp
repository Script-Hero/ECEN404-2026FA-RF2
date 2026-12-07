// U3 scanner for the console PCB (env pcb_scan). Hops Wi-Fi channels 1..13 in
// promiscuous mode, keeps a table of every MAC streaming '@@' video (scan.h), and
// sends one SCAN frame per drone to U2 over IO33 (Serial2, 1 Mbaud, proto.h
// framing) once a second, plus straight away when a drone is new. U2 relays them
// to the host. Receive only: WIFI_MODE_NULL + promiscuous, no STA, no TX, no nRF.
// UART0 (J3) prints a one-line status per second for bring-up.
#include <Arduino.h>
#include "esp_event.h"
#include "esp_wifi.h"
#include "nvs_flash.h"
#include "proto.h"
#include "sniff.h"
#include "scan.h"

#define FW_VERSION "drone_console-scan 1.1.0"
#define DRONE_SSID_PREFIX "WE FONE FPV"   // only used to list idle (beacon-only) drones
#define UPLINK_BAUD 1000000
#define DWELL_MS 120
#define REPORT_MS 1000

static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static scan_ent_t table[SCAN_MAX];
static volatile int cur_ch = 1;
static uint16_t tx_seq = 0;

static void rx_cb(void *buf, wifi_promiscuous_pkt_type_t type)
{
    (void)type;
    const wifi_promiscuous_pkt_t *pk = (const wifi_promiscuous_pkt_t *)buf;
    const wifi_pkt_rx_ctrl_t &rc = pk->rx_ctrl;
    sniff_pkt_t p;
    int kind = sniff_parse(pk->payload, rc.sig_len, DRONE_SSID_PREFIX, &p);
    uint32_t now = millis();
    if (kind == SNIFF_BEACON) {
        if (p.ssid) {
            // Known entries get labelled; a beacon with the drone SSID prefix also lists a
            // drone that is on but not streaming (idle), with the channel its beacon names.
            portENTER_CRITICAL(&mux);
            scan_beacon(table, p.bssid, (const char *)p.ssid, p.ssid_len, p.beacon_ch, p.tsf_s,
                        rc.rssi, now, p.ssid_match);
            portEXIT_CRITICAL(&mux);
        }
        return;
    }
    if (kind != SNIFF_DATA || p.prot || p.udp_dport < 0)
        return;
    sniff_vid_t v;
    if (sniff_video(p.udp, p.udp_len, &v) != 0)
        return;
    // The radio's own channel, not cur_ch: packets still arriving during a hop would
    // otherwise be tagged with the channel we're moving to.
    int ch = rc.channel ? (int)rc.channel : cur_ch;
    portENTER_CRITICAL(&mux);
    scan_video(table, p.ta, ch, rc.rssi, now);
    portEXIT_CRITICAL(&mux);
}

static void send_frame(uint8_t type, const uint8_t *pl, int n)
{
    static uint8_t wire[PROTO_MAX_WIRE];
    int wn = proto_frame(type, tx_seq++, pl, n, wire);
    Serial2.write(wire, wn);
}

static void send_log(const char *text)
{
    uint8_t buf[64];
    int n = (int)strlen(text);
    if (n > 62) n = 62;
    buf[0] = 0;
    memcpy(buf + 1, text, n);
    send_frame(PROTO_LOG, buf, n + 1);
}

void setup()
{
    Serial.begin(115200);
    Serial2.begin(UPLINK_BAUD, SERIAL_8N1, /*rx=*/32, /*tx=*/33);
    delay(100);
    Serial.println(FW_VERSION);
    scan_init(table);
    nvs_flash_init();
    esp_event_loop_create_default();
    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    esp_wifi_init(&cfg);
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    esp_wifi_set_mode(WIFI_MODE_NULL);       // never a station; receive only
    esp_wifi_start();
    wifi_promiscuous_filter_t f = { .filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT | WIFI_PROMIS_FILTER_MASK_DATA };
    esp_wifi_set_promiscuous_filter(&f);
    esp_wifi_set_promiscuous_rx_cb(rx_cb);
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(1, WIFI_SECOND_CHAN_NONE);
    send_log("scan up: " FW_VERSION);
}

void loop()
{
    static uint32_t last_hop = 0, last_report = 0, last_hello = 0;
    uint32_t now = millis();

    if (now - last_hop >= DWELL_MS) {
        last_hop = now;
        int next = cur_ch % 13 + 1;
        portENTER_CRITICAL(&mux);
        if (next == 1) scan_cycle_end(table);   // ch 13 done: commit best-RSSI channels
        cur_ch = next;
        portEXIT_CRITICAL(&mux);
        esp_wifi_set_channel(next, WIFI_SECOND_CHAN_NONE);
    }

    // Copy what needs sending under the mux, then write outside it.
    bool periodic = now - last_report >= REPORT_MS;
    if (periodic) last_report = now;
    uint8_t out[SCAN_MAX][52];
    int lens[SCAN_MAX], cnt = 0, live = 0;
    portENTER_CRITICAL(&mux);
    scan_expire(table, now);
    for (int i = 0; i < SCAN_MAX; i++) {
        if (!table[i].used) continue;
        live++;
        if (!table[i].ready) continue;       // first report waits for a best-RSSI channel
        if (periodic || table[i].is_new)
            lens[cnt] = scan_pack(&table[i], now, out[cnt]), cnt++;
    }
    portEXIT_CRITICAL(&mux);
    for (int i = 0; i < cnt; i++)
        send_frame(PROTO_SCAN, out[i], lens[i]);
    // Heartbeat: an empty SCAN once a second, so U2 knows U3 is up even with no drone
    // streaming (U2 counts it as alive and doesn't relay it).
    if (periodic)
        send_frame(PROTO_SCAN, nullptr, 0);

    // Repeat the hello every 10 s so U2 (and the app) see U3 after either reboots.
    if (now - last_hello >= 10000) {
        last_hello = now;
        send_log("scan up: " FW_VERSION);
    }
    if (periodic)
        Serial.printf("scan ch=%d drones=%d\n", cur_ch, live);
    delay(2);
}
