// Bench emulator of the drone and its remote (see platformio.ini). Core 0: Wi-Fi task
// (video replay + status UDP). Core 1: nRF24 task (remote/drone XN297 frames) and the
// Arduino loop, which reads line commands from Serial:
//
//   ping                      -> OK pong
//   demo on|off               everything a viewer wants: video (retry 1), status UDP, nRF
//                             remote+drone. ON AT BOOT: opening the CP2102 port resets the ESP32,
//                             so a running console still sees traffic after any host tool exits
//   info                      -> OK info key=value ... (counters, settings)
//   ch N                      Wi-Fi channel 1..13 (restarts the AP)
//   video on|off              replay the captured frames
//   fps N                     video frame rate 1..20
//   loss I                    never send packet index I of a frame (-1 = send all)
//   dst bcast|ucast           video/status addr1: broadcast or the fake phone MAC
//   retry N                   send each video packet N more times (0..3), standing in for the
//                             drone's retransmissions. Plain copies with a fresh 802.11 seq: the
//                             driver refuses both the retry bit and our own seq numbers
//   status on|off             drone 0x66 status + ff535408 acks + phone 08/09 heartbeats
//   nrf off|remote|both|drone|bind
//   e2 HEX18                  remote control bytes b4..b12 (b1/b3/b13 filled in here)
//   a0 HEX32                  drone telemetry payload (b13 filled in here)
//   pa 0..3                   nRF power (-18/-12/-6/0 dBm)
//
// Every reply is one line starting "OK" or "ERR". Nothing here talks to a real drone.
#include <Arduino.h>
#include <SPI.h>
#include "esp_event.h"
#include "esp_wifi.h"
#include "nvs_flash.h"
#include "frames.h"
#include "xn297_tx.h"

#define FW "drone_emulator 1.2.0"

// ---------------------------------------------------------------- shared state
static volatile int wifi_ch = 6;
static volatile bool video_on = false, status_on = false, dst_bcast = true;   // unicast to the absent phone is retried and caps ~3 fps
static volatile int fps = 10, loss_idx = -1, retries = 0;
static volatile uint32_t frames_sent, pkts_sent, tx_err, status_sent;
static uint8_t ap_mac[6];
static char ssid[33];
static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;

enum NrfMode { N_OFF, N_REMOTE, N_BOTH, N_DRONE, N_BIND };
static volatile int nrf_mode = N_OFF;
static volatile bool nrf_ok = false;
static volatile int nrf_pa = 1;
static volatile uint32_t nrf_tx, nrf_fail;
static uint8_t e2_ctrl[9] = { 0x80, 0x80, 0x80, 0x80, 0x00, 0x00, 0x40, 0x00, 0x00 };   // b4..b12
static uint8_t a0_pl[16] = { 0xa0, 0x17, 0x00, 0x00, 0x00, 0x00, 0x04, 0x00, 0x1f, 0xe2, 0x71, 0x00, 0x00, 0x8d, 0xa4, 0xad };

static const uint8_t PHONE_MAC[6] = { 0x02, 0x00, 0x00, 0x00, 0x00, 0x02 };
static const uint8_t BCAST[6] = { 0xff, 0xff, 0xff, 0xff, 0xff, 0xff };
static const uint8_t DRONE_IP[4] = { 172, 16, 10, 1 }, PHONE_IP[4] = { 172, 16, 10, 2 };

// ---------------------------------------------------------------- Wi-Fi
static uint16_t ip_id;

// One non-QoS 802.11 data frame carrying IPv4/UDP. ds: 2 = FromDS (drone AP -> phone),
// 1 = ToDS (phone -> drone). Returns the frame length.
static int build_udp(uint8_t *f, int ds, const uint8_t *src_ip, const uint8_t *dst_ip,
                     uint16_t sport, uint16_t dport, const uint8_t *pl, int plen)
{
    const uint8_t *dst = dst_bcast ? BCAST : PHONE_MAC;
    f[0] = 0x08;
    f[1] = (uint8_t)(ds == 2 ? 0x02 : 0x01);
    f[2] = f[3] = 0;
    if (ds == 2) {                      // addr1 DA, addr2 BSSID, addr3 SA
        memcpy(f + 4, dst, 6);
        memcpy(f + 10, ap_mac, 6);
        memcpy(f + 16, ap_mac, 6);
    } else {                            // addr1 BSSID, addr2 SA, addr3 DA
        memcpy(f + 4, ap_mac, 6);
        memcpy(f + 10, PHONE_MAC, 6);
        memcpy(f + 16, ap_mac, 6);
    }
    f[22] = f[23] = 0;                  // the driver fills in the sequence number
    static const uint8_t snap[8] = { 0xaa, 0xaa, 0x03, 0, 0, 0, 0x08, 0x00 };
    memcpy(f + 24, snap, 8);
    uint8_t *ip = f + 32;
    int tot = 20 + 8 + plen;
    ip[0] = 0x45; ip[1] = 0;
    ip[2] = (uint8_t)(tot >> 8); ip[3] = (uint8_t)tot;
    ip_id++;
    ip[4] = (uint8_t)(ip_id >> 8); ip[5] = (uint8_t)ip_id;
    ip[6] = 0x40; ip[7] = 0;            // don't fragment
    ip[8] = 64; ip[9] = 17;
    ip[10] = ip[11] = 0;
    memcpy(ip + 12, src_ip, 4);
    memcpy(ip + 16, dst_ip, 4);
    uint32_t s = 0;
    for (int k = 0; k < 20; k += 2)
        s += (ip[k] << 8) | ip[k + 1];
    while (s >> 16)
        s = (s & 0xFFFF) + (s >> 16);
    uint16_t c = (uint16_t)~s;
    ip[10] = (uint8_t)(c >> 8); ip[11] = (uint8_t)c;
    uint8_t *u = ip + 20;
    u[0] = (uint8_t)(sport >> 8); u[1] = (uint8_t)sport;
    u[2] = (uint8_t)(dport >> 8); u[3] = (uint8_t)dport;
    u[4] = (uint8_t)((8 + plen) >> 8); u[5] = (uint8_t)(8 + plen);
    u[6] = u[7] = 0;                    // no UDP checksum (allowed for IPv4)
    memcpy(u + 8, pl, plen);
    return 32 + tot;
}

static void tx_frame(const uint8_t *f, int len)
{
    for (int tries = 0; tries < 200; tries++) {
        esp_err_t e = esp_wifi_80211_tx(WIFI_IF_AP, f, len, true);   // false is refused once the AP is up
        if (e == ESP_OK)
            return;
        if (e != ESP_ERR_NO_MEM) {      // a real error, not a full queue
            tx_err++;
            return;
        }
        vTaskDelay(1);
    }
    tx_err++;
}

static void ap_start(int ch)
{
    wifi_config_t c;
    memset(&c, 0, sizeof(c));
    strncpy((char *)c.ap.ssid, ssid, sizeof(c.ap.ssid));
    c.ap.ssid_len = strlen(ssid);
    c.ap.channel = ch;
    c.ap.authmode = WIFI_AUTH_OPEN;     // the drone's network is open too
    c.ap.max_connection = 1;
    c.ap.beacon_interval = 1000;        // the drone beacons every 1000 TU
    esp_wifi_stop();
    esp_wifi_set_config(WIFI_IF_AP, &c);
    esp_wifi_set_bandwidth(WIFI_IF_AP, WIFI_BW_HT20);
    esp_wifi_config_80211_tx_rate(WIFI_IF_AP, WIFI_PHY_RATE_MCS7_LGI);   // the drone's rate
    esp_wifi_start();
    esp_wifi_set_bandwidth(WIFI_IF_AP, WIFI_BW_HT20);
    esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE);
    wifi_ch = ch;
}

static void wifi_init()
{
    nvs_flash_init();
    esp_event_loop_create_default();
    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    esp_wifi_init(&cfg);
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    esp_wifi_set_mode(WIFI_MODE_AP);
    esp_wifi_set_protocol(WIFI_IF_AP, WIFI_PROTOCOL_11B | WIFI_PROTOCOL_11G | WIFI_PROTOCOL_11N);
    esp_wifi_get_mac(WIFI_IF_AP, ap_mac);
    snprintf(ssid, sizeof(ssid), "WE FONE FPV-emu%02x%02x%02x", ap_mac[3], ap_mac[4], ap_mac[5]);
    ap_start(wifi_ch);
}

static void wifi_task(void *)
{
    static uint8_t f[1600], pkt[1400];
    uint8_t ctr = 0, ack_xx = 0;
    uint32_t next_frame = millis(), next_status = millis(), next_hb = millis();
    for (;;) {
        uint32_t now = millis();
        if (video_on && (int32_t)(now - next_frame) >= 0) {
            next_frame = now + 1000 / fps;
            int fi = ctr % EMU_NFRAMES;
            for (int idx = 0; idx < EMU_FRAME_PKTS; idx++) {
                if (idx == loss_idx)
                    continue;
                const emu_pkt_t &p = EMU_PKTS[fi][idx];
                memcpy(pkt, EMU_BLOB + p.off, p.len);
                pkt[2] = ctr;                                   // fresh frame counter
                int n = build_udp(f, 2, DRONE_IP, PHONE_IP, 8888, 8888, pkt, p.len);
                tx_frame(f, n);
                pkts_sent++;
                for (int r = 0; r < retries; r++)               // plain copies: the driver refuses the retry bit
                    tx_frame(f, n);
            }
            frames_sent++;
            ctr++;
        }
        if (status_on && (int32_t)(now - next_status) >= 0) {
            next_status = now + 200;                            // ~5/s like the drone
            uint8_t s[10] = { 0x66, 37, 0, 0, 0, 0, 0, 0, 0, 0 };   // 3.7 V, landed
            for (int k = 1; k <= 8; k++)
                s[9] ^= s[k];
            int n = build_udp(f, 2, DRONE_IP, PHONE_IP, 63922, 8081, s, 10);
            tx_frame(f, n);
            status_sent++;
        }
        if (status_on && (int32_t)(now - next_hb) >= 0) {
            next_hb = now + 500;
            uint8_t hb[5] = { 0x09, 172, 16, 10, 2 };            // phone keep-alive
            int n = build_udp(f, 1, PHONE_IP, DRONE_IP, 50000, 8080, hb, 5);
            tx_frame(f, n);
            hb[0] = 0x08;                                       // phone video request
            n = build_udp(f, 1, PHONE_IP, DRONE_IP, 50000, 8080, hb, 5);
            tx_frame(f, n);
            uint8_t ack[5] = { 0xff, 0x53, 0x54, 0x08, ack_xx++ };   // drone ack (XX = counter here)
            n = build_udp(f, 2, DRONE_IP, PHONE_IP, 8080, 50000, ack, 5);
            tx_frame(f, n);
            status_sent += 3;
        }
        vTaskDelay(1);
    }
}

// ---------------------------------------------------------------- nRF24 (transmit)
static const int PIN_CSN = 22, PIN_SCK = 18, PIN_MISO = 19, PIN_MOSI = 23;
static const int PIN_CE_A = 5, PIN_CE_B = 17;       // same wiring as the console firmware
static SPISettings spiCfg(8000000, MSBFIRST, SPI_MODE0);
static const uint8_t HOPS[4] = { 54, 61, 65, 63 };
static const uint8_t DRONE_ADDR[4] = { 0xCC, 0xDD, 0xEE, 0xDD };

static inline void ce(bool on) { digitalWrite(PIN_CE_A, on); digitalWrite(PIN_CE_B, on); }

static uint8_t cmd(uint8_t c, const uint8_t *out, uint8_t *in, int n)
{
    SPI.beginTransaction(spiCfg);
    digitalWrite(PIN_CSN, LOW);
    uint8_t st = SPI.transfer(c);
    for (int i = 0; i < n; i++) {
        uint8_t b = SPI.transfer(out ? out[i] : 0xFF);
        if (in) in[i] = b;
    }
    digitalWrite(PIN_CSN, HIGH);
    SPI.endTransaction();
    return st;
}
static uint8_t rreg(uint8_t r) { uint8_t v; cmd(r & 0x1F, nullptr, &v, 1); return v; }
static void wreg(uint8_t r, uint8_t v) { cmd(0x20 | (r & 0x1F), &v, nullptr, 1); }

static bool nrf_present()
{
    uint8_t old = rreg(0x03);
    wreg(0x03, 0x02);
    bool ok = rreg(0x03) == 0x02;
    wreg(0x03, 0x01);
    ok = ok && rreg(0x03) == 0x01;
    wreg(0x03, old);
    return ok;
}

static void nrf_config()
{
    static const uint8_t addr[3] = { 0x55, 0x0F, 0x71 };     // = the console's RX_ADDR_P0
    ce(false);
    wreg(0x00, 0x00);
    wreg(0x01, 0x00);                   // no auto-ack
    wreg(0x04, 0x00);                   // no retransmit
    wreg(0x03, 0x01);                   // aw = 3
    cmd(0x20 | 0x10, addr, nullptr, 3); // TX_ADDR
    wreg(0x1C, 0x00);
    wreg(0x1D, 0x00);
    wreg(0x07, 0x70);
    cmd(0xE1, nullptr, nullptr, 0);     // flush TX
    wreg(0x06, (uint8_t)(nrf_pa << 1)); // 1 Mbps, power
    wreg(0x00, 0x02);                   // PWR_UP, PTX, CRC off (XN297 CRC is in the payload)
    delay(3);
}

static void nrf_send(int ch, const uint8_t raw[32])
{
    wreg(0x05, (uint8_t)ch);
    wreg(0x07, 0x70);
    cmd(0xA0, raw, nullptr, 32);        // W_TX_PAYLOAD
    ce(true);
    delayMicroseconds(15);
    ce(false);
    uint32_t t = micros();
    while (!(cmd(0xFF, nullptr, nullptr, 0) & 0x20)) {   // TX_DS
        if (micros() - t > 2000) {
            nrf_fail++;
            cmd(0xE1, nullptr, nullptr, 0);
            return;
        }
    }
    wreg(0x07, 0x70);
    nrf_tx++;
}

static void nrf_send_payload(int ch, const uint8_t *pl, int plen, int pid)
{
    uint8_t raw[32];
    xn297_encode(DRONE_ADDR, 4, pl, plen, pid, 0, raw);
    for (int k = 4 + plen + 4; k < 32; k++)
        raw[k] = (uint8_t)esp_random();
    nrf_send(ch, raw);
}

static void nrf_task(void *)
{
    int hop = 0, pid = 0, n = 0;
    int last_pa = nrf_pa;
    TickType_t wake = xTaskGetTickCount();
    for (;;) {
        vTaskDelayUntil(&wake, pdMS_TO_TICKS(4));   // ~one packet per 4 ms like the remote
        if (!nrf_ok || nrf_mode == N_OFF)
            continue;
        if (last_pa != nrf_pa) {
            last_pa = nrf_pa;
            wreg(0x06, (uint8_t)(nrf_pa << 1));
        }
        pid = (pid + 1) & 3;
        if (nrf_mode == N_BIND) {
            uint8_t b[16] = { 0x00, 40, 0x00, 0x00, 54, 61, 65, 63, 0, 0, 0x40, 0, 0xa5, 0, 0xa4, 0xad };
            drone_fix_checksum(b, 1);
            nrf_send_payload(40, b, 16, pid);
            continue;
        }
        int ch = HOPS[hop], next = HOPS[(hop + 1) & 3];
        hop = (hop + 1) & 3;
        if (nrf_mode == N_REMOTE || nrf_mode == N_BOTH) {
            uint8_t p[16] = { 0xe2, (uint8_t)next, 0x71, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xa4, 0xad };
            portENTER_CRITICAL(&mux);
            memcpy(p + 4, e2_ctrl, 9);
            portEXIT_CRITICAL(&mux);
            drone_fix_checksum(p, 1);
            nrf_send_payload(ch, p, 16, pid);
        }
        if (nrf_mode == N_BOTH || nrf_mode == N_DRONE) {
            delayMicroseconds(300);         // drone answers ~0.6 ms after the remote's start
            if (nrf_mode == N_DRONE || (n++ & 1)) {
                uint8_t a[16];
                portENTER_CRITICAL(&mux);
                memcpy(a, a0_pl, 16);
                portEXIT_CRITICAL(&mux);
                drone_fix_checksum(a, 0);
                nrf_send_payload(ch, a, 16, pid);
            } else {
                nrf_send_payload(ch, nullptr, 0, pid);   // empty ack
            }
        }
    }
}

static void nrf_init()
{
    pinMode(PIN_CSN, OUTPUT);
    digitalWrite(PIN_CSN, HIGH);
    pinMode(PIN_CE_A, OUTPUT);
    pinMode(PIN_CE_B, OUTPUT);
    ce(false);
    SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_CSN);
    delay(100);
    nrf_ok = nrf_present();
    if (nrf_ok)
        nrf_config();
    xTaskCreatePinnedToCore(nrf_task, "nrf", 4096, nullptr, 5, nullptr, 1);
}

// ---------------------------------------------------------------- commands
static int hexval(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static bool parse_hex(const String &s, uint8_t *out, int n)
{
    if ((int)s.length() != 2 * n)
        return false;
    for (int i = 0; i < n; i++) {
        int h = hexval(s[2 * i]), l = hexval(s[2 * i + 1]);
        if (h < 0 || l < 0)
            return false;
        out[i] = (uint8_t)(h << 4 | l);
    }
    return true;
}

static void demo(bool on)
{
    video_on = on;
    status_on = on;
    retries = on ? 1 : 0;
    nrf_mode = on && nrf_ok ? N_BOTH : N_OFF;
}

static void info()
{
    static const char *modes[] = { "off", "remote", "both", "drone", "bind" };
    Serial.printf("OK info fw=%s mac=%02x:%02x:%02x:%02x:%02x:%02x ssid=%s ch=%d video=%d fps=%d loss=%d "
                  "dst=%s retry=%d frames=%u pkts=%u txerr=%u status=%d statsent=%u nrf=%s nrfok=%d pa=%d "
                  "nrftx=%u nrffail=%u\n",
                  FW, ap_mac[0], ap_mac[1], ap_mac[2], ap_mac[3], ap_mac[4], ap_mac[5], ssid, wifi_ch,
                  video_on, fps, loss_idx, dst_bcast ? "bcast" : "ucast", retries, frames_sent, pkts_sent, tx_err,
                  status_on, status_sent, modes[nrf_mode], nrf_ok, nrf_pa, nrf_tx, nrf_fail);
}

static void handle(String line)
{
    line.trim();
    int sp = line.indexOf(' ');
    String c = sp < 0 ? line : line.substring(0, sp);
    String a = sp < 0 ? String() : line.substring(sp + 1);
    a.trim();
    bool on = a == "on";
    if (c == "ping") { Serial.println("OK pong"); return; }
    if (c == "info") { info(); return; }
    if (c == "demo") {
        demo(on);
    } else if (c == "ch") {
        int ch = a.toInt();
        if (ch < 1 || ch > 13) { Serial.println("ERR ch 1..13"); return; }
        ap_start(ch);
    } else if (c == "video") {
        video_on = on;
    } else if (c == "fps") {
        int v = a.toInt();
        if (v < 1 || v > 20) { Serial.println("ERR fps 1..20"); return; }
        fps = v;
    } else if (c == "loss") {
        loss_idx = a.toInt();
    } else if (c == "retry") {
        int v = a.toInt();
        if (v < 0 || v > 3) { Serial.println("ERR retry 0..3"); return; }
        retries = v;
    } else if (c == "dst") {
        dst_bcast = a == "bcast";
    } else if (c == "status") {
        status_on = on;
    } else if (c == "nrf") {
        static const char *modes[] = { "off", "remote", "both", "drone", "bind" };
        int m = -1;
        for (int i = 0; i < 5; i++)
            if (a == modes[i]) m = i;
        if (m < 0) { Serial.println("ERR nrf off|remote|both|drone|bind"); return; }
        if (m != N_OFF && !nrf_ok) { Serial.println("ERR no nRF24 chip"); return; }
        nrf_mode = m;
    } else if (c == "e2") {
        uint8_t v[9];
        if (!parse_hex(a, v, 9)) { Serial.println("ERR e2 needs 18 hex chars (b4..b12)"); return; }
        portENTER_CRITICAL(&mux);
        memcpy(e2_ctrl, v, 9);
        portEXIT_CRITICAL(&mux);
    } else if (c == "a0") {
        uint8_t v[16];
        if (!parse_hex(a, v, 16)) { Serial.println("ERR a0 needs 32 hex chars"); return; }
        portENTER_CRITICAL(&mux);
        memcpy(a0_pl, v, 16);
        portEXIT_CRITICAL(&mux);
    } else if (c == "pa") {
        int v = a.toInt();
        if (v < 0 || v > 3) { Serial.println("ERR pa 0..3"); return; }
        nrf_pa = v;
    } else {
        Serial.println("ERR unknown command");
        return;
    }
    Serial.println("OK " + line);
}

void setup()
{
    Serial.setRxBufferSize(512);
    Serial.begin(115200);
    delay(100);
    esp_log_level_set("wifi", ESP_LOG_NONE);   // driver errors would flood the command replies
    wifi_init();
    nrf_init();
    xTaskCreatePinnedToCore(wifi_task, "emu_wifi", 6144, nullptr, 3, nullptr, 0);
    demo(true);
    Serial.printf("OK ready %s (demo on)\n", FW);
}

void loop()
{
    static String buf;
    while (Serial.available()) {
        char ch = (char)Serial.read();
        if (ch == '\n' || ch == '\r') {
            if (buf.length())
                handle(buf);
            buf = "";
        } else if (buf.length() < 120) {
            buf += ch;
        }
    }
    delay(2);
}
