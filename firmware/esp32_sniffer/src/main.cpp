// Passive sniffer for '@@' drone video (docs/KNOWLEDGE.md §9, option B).
//
// The ESP32 never associates or transmits. It hops channels and locks onto the
// one where it hears valid '@@...##' video packets, from any transmitter in any
// direction. Detection is by payload only: the SSID and the known drone MAC are
// just labels ("known=1") and can be cleared with "k0".
// Serial output (921600 baud), read by tools/esp32_sniff.py:
//   "I ..."                        info / events
//   "S k=v k=v ..."                stats for the last second (all video sources together)
//   "D src=MAC k=v ..."            per-source stats for the last second
//   "J src=MAC ctr=N cnt=N got=N have=HEX len=N sum=N\n"
//                                  followed by exactly len raw bytes: '@@' payloads
//                                  0..got-1 (info block + JPEG). got < cnt means a
//                                  partial frame: the good prefix of an incomplete one
// Serial input: "c<n>\n" lock channel n (c0 = rescan), "s0\n"/"s1\n" snapshots off/on,
//               "k0\n" forget the known SSID/MAC labels.
#include <Arduino.h>
#include "esp_event.h"
#include "esp_wifi.h"
#include "nvs_flash.h"
#include "sniff.h"

#ifndef BAUD
#define BAUD 921600
#endif
#define HOP_MS 200           // dwell per channel while searching (video is ~600 frames/s)
#define PARTIAL_AFTER_MS 250 // no complete frame for this long -> send an incomplete frame's good prefix
#define LOST_MS 5000         // no video this long while locked -> rescan
#define SNAP_IDLE_MS 1000    // snapshot source silent this long -> take snapshots from another source
#define SRC_REPORT_MS 10000  // print "D" lines for sources heard within this

// Labels only: which source is "our" drone. Never used to detect or filter.
static const char *ssid_prefix = "WE FONE FPV";
static uint8_t known_mac[6] = {0x78, 0x53, 0xd9, 0x7a, 0xd1, 0x29};

struct Stats {
    uint32_t all, drone, beacons, data, retry, ht, nonht, agg, sgi, ldpc, cwb40, trunc;
    uint32_t mcs[8], mcs_hi;
    int32_t rssi_sum;
    int rssi_min, rssi_max;
    uint32_t vid, vid_bytes, status, other_udp, bad_vid;
    uint32_t seq_new, seq_gap, seq_dup;
    uint32_t fdone, fabandon;
    uint32_t prot;           // encrypted data frames on the channel (payload invisible)
};

static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static Stats st;
static sniff_src_t srcs[SNIFF_MAX_SRC];

static volatile int cur_ch = 1;
static volatile bool locked = false, manual = false;
static volatile int seen_video = 0;       // set by the callback, consumed by loop()
static volatile uint32_t last_vid_ms = 0;

// snapshot: one frame's payloads from one source, collected only while snap_state == 1
static uint8_t *slots;
static volatile int snap_state = 0;       // 0 off, 1 collecting, 2 ready for loop()
static sniff_snap_t snap;
static int snap_src = -1;                 // index into srcs, -1 = not bound yet
static uint8_t snap_mac[6];
static bool snaps_on = true;

static void reset_stats()
{
    memset(&st, 0, sizeof(st));
    st.rssi_min = 127;
    st.rssi_max = -127;
}

static bool is_known(const uint8_t *mac)
{
    return memcmp(mac, known_mac, 6) == 0;
}

static void fmt_mac(char *out, const uint8_t *m)
{
    sprintf(out, "%02x:%02x:%02x:%02x:%02x:%02x", m[0], m[1], m[2], m[3], m[4], m[5]);
}

static void snap_restart(int idx)
{
    sniff_snap_reset(&snap, millis());
    snap_src = idx;
    if (idx >= 0)
        memcpy(snap_mac, srcs[idx].mac, 6);
}

// Called from rx_cb with the packet's source; rx_cb owns snap while snap_state == 1.
static void store_snapshot(int idx, const sniff_vid_t &v, uint32_t now)
{
    if (snap_src != idx) {
        bool bound_alive = snap_src >= 0 && srcs[snap_src].used &&
                           memcmp(srcs[snap_src].mac, snap_mac, 6) == 0 &&
                           now - srcs[snap_src].last_ms < SNAP_IDLE_MS;
        if (bound_alive)
            return;
        snap_restart(idx);
    }
    if (sniff_snap_feed(&snap, &v, slots, now, PARTIAL_AFTER_MS)) {
        __sync_synchronize();
        snap_state = 2;
    }
}

static void count_phy(const wifi_pkt_rx_ctrl_t &rc, sniff_src_t *s)
{
    if (rc.sig_mode) {
        st.ht++;
        if (rc.mcs < 8) st.mcs[rc.mcs]++; else st.mcs_hi++;
        st.sgi += rc.sgi;
        st.ldpc += rc.fec_coding;
        st.cwb40 += rc.cwb;
    } else {
        st.nonht++;
    }
    st.agg += rc.aggregation;
    st.rssi_sum += rc.rssi;
    if (rc.rssi < st.rssi_min) st.rssi_min = rc.rssi;
    if (rc.rssi > st.rssi_max) st.rssi_max = rc.rssi;
    s->rssi_sum += rc.rssi;
    s->rssi_n++;
}

static void rx_cb(void *buf, wifi_promiscuous_pkt_type_t type)
{
    const wifi_promiscuous_pkt_t *pk = (const wifi_promiscuous_pkt_t *)buf;
    const wifi_pkt_rx_ctrl_t &rc = pk->rx_ctrl;
    uint32_t now = millis();
    sniff_pkt_t p;
    int kind = sniff_parse(pk->payload, rc.sig_len, ssid_prefix, &p);

    portENTER_CRITICAL(&mux);
    st.all++;
    if (kind == SNIFF_BEACON) {
        if (p.ssid_match)
            memcpy(known_mac, p.bssid, 6);   // label only
        sniff_src_t *s = sniff_src_find(srcs, p.bssid);
        if (s) {                             // a video source that is also an AP
            s->frames++;
            s->last_ms = now;
            st.drone++;
            st.beacons++;
        }
        portEXIT_CRITICAL(&mux);
        return;
    }
    if (kind != SNIFF_DATA) {
        portEXIT_CRITICAL(&mux);
        return;
    }
    st.prot += p.prot;
    portEXIT_CRITICAL(&mux);

    sniff_vid_t v;
    bool is_vid = p.udp_dport >= 0 && sniff_video(p.udp, p.udp_len, &v) == 0;
    int idx = -1;

    portENTER_CRITICAL(&mux);
    sniff_src_t *s = sniff_src_find(srcs, p.ta);
    if (!s && is_vid) {
        s = sniff_src_add(srcs, p.ta, cur_ch, now);
        if (s - srcs == snap_src && snap_state == 1)
            snap_restart(-1);                // evicted the snapshot source
    }
    if (s) {
        idx = s - srcs;
        s->frames++;
        s->last_ms = now;
        st.drone++;
        st.data++;
        st.retry += p.retry;
        count_phy(rc, s);
        st.trunc += p.truncated;
        if (is_vid) {
            sniff_src_seq(s, p.seq);     // video only: other traffic may use another counter
            s->ch = cur_ch;
            st.vid++;
            st.vid_bytes += v.plen;
            int f = sniff_src_video(s, &v);
            if (f & SNIFF_COMPLETED) st.fdone++;
            if (f & SNIFF_ABANDONED) st.fabandon++;
        } else if (p.udp_dport == 8888) {
            st.bad_vid++;
        } else if (p.udp_dport == 8081) {
            st.status++;
        } else if (p.udp_dport >= 0) {
            st.other_udp++;
        }
    }
    bool snap_ok = is_vid && s && s->confirmed;
    portEXIT_CRITICAL(&mux);

    if (is_vid) {
        seen_video = 1;
        last_vid_ms = now;
    }
    if (snap_ok && snap_state == 1)
        store_snapshot(idx, v, now);
}

static void set_channel(int ch)
{
    cur_ch = ch;
    esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE);
}

static void handle_command(const char *line)
{
    if (line[0] == 'c') {
        int ch = atoi(line + 1);
        if (ch >= 1 && ch <= 13) {
            manual = true;
            locked = true;
            set_channel(ch);
            Serial.printf("I channel locked ch=%d (manual)\n", ch);
        } else {
            manual = false;
            locked = false;
            Serial.printf("I rescanning\n");
        }
    } else if (line[0] == 's') {
        snaps_on = line[1] == '1';
        if (snaps_on && snap_state == 0 && slots) {
            snap_restart(-1);
            snap_state = 1;
        }
        if (!snaps_on) snap_state = 0;
        Serial.printf("I snapshots %s\n", snaps_on ? "on" : "off");
    } else if (line[0] == 'k' && line[1] == '0') {
        portENTER_CRITICAL(&mux);
        ssid_prefix = NULL;
        memset(known_mac, 0, 6);
        portEXIT_CRITICAL(&mux);
        Serial.printf("I known labels cleared (no SSID prefix, no known MAC)\n");
    } else if (line[0] == 't' && slots) {
        // Self-test: push a synthetic frame of "t<n>" packets (default 44; ctr 200, byte k = k*31+7)
        // through sniff_video() and the snapshot path. tools/esp32_sniff.py --selftest
        // checks the bytes that come back.
        snap_state = 0;
        delay(20);
        static uint8_t pkt[SNIFF_SLOT + 10];
        int cnt = atoi(line + 1);
        if (cnt < 1 || cnt > SNIFF_MAX_PKTS) cnt = 44;
        const int plen = 1390, total = plen + 10;
        snap_restart(-1);
        memset(snap_mac, 0, 6);
        for (int idx = 0; idx < cnt; idx++) {
            uint8_t hdr[8] = {'@', '@', 200, 0, (uint8_t)cnt, (uint8_t)idx, total & 0xff, total >> 8};
            memcpy(pkt, hdr, 8);
            for (int i = 0; i < plen; i++)
                pkt[8 + i] = (uint8_t)((uint32_t)(idx * plen + i) * 31 + 7);
            pkt[8 + plen] = '#';
            pkt[9 + plen] = '#';
            sniff_vid_t v;
            if (sniff_video(pkt, total, &v) == 0 && sniff_snap_feed(&snap, &v, slots, millis(), PARTIAL_AFTER_MS)) {
                __sync_synchronize();
                snap_state = 2;
            }
        }
        Serial.printf("I selftest frame queued\n");
    }
}

void setup()
{
    Serial.setTxBufferSize(8192);
    Serial.begin(BAUD);
    delay(200);
    reset_stats();
    slots = (uint8_t *)malloc(SNIFF_MAX_PKTS * SNIFF_SLOT);
    if (!slots) {
        snaps_on = false;
        Serial.printf("I snapshots disabled: no memory\n");
    }
    nvs_flash_init();
    esp_event_loop_create_default();
    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    esp_wifi_init(&cfg);
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    esp_wifi_set_mode(WIFI_MODE_NULL);
    esp_wifi_start();
    wifi_promiscuous_filter_t f = {.filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT | WIFI_PROMIS_FILTER_MASK_DATA};
    esp_wifi_set_promiscuous_filter(&f);
    esp_wifi_set_promiscuous_rx_cb(rx_cb);
    esp_wifi_set_promiscuous(true);
    set_channel(1);
    snap_restart(-1);
    if (snaps_on) snap_state = 1;
    char m[18];
    fmt_mac(m, known_mac);
    // leading \n: the ROM bootloader's output (74880 baud, garbage here) has no newline
    // leading \n: the ROM bootloader's output (garbage at this baud) doesn't end in a newline
    Serial.printf("\nI ready esp32_sniffer v2 detect=video-signature known_mac=%s ssid_prefix=\"%s\" heap=%u\n",
                  m, ssid_prefix, (unsigned)ESP.getFreeHeap());
}

static void send_snapshot()
{
    uint32_t len = 0, sum = 0;
    for (int i = 0; i < snap.send_cnt; i++) {
        len += snap.lens[i];
        const uint8_t *p = slots + i * SNIFF_SLOT;
        for (int j = 0; j < snap.lens[i]; j++) sum += p[j];
    }
    char m[18];
    fmt_mac(m, snap_mac);
    Serial.printf("J src=%s ctr=%d cnt=%d got=%d have=%08x%08x len=%u sum=%u\n", m, snap.ctr, snap.cnt,
                  snap.send_cnt, (unsigned)(snap.have >> 32), (unsigned)snap.have,
                  (unsigned)len, (unsigned)sum);
    for (int i = 0; i < snap.send_cnt; i++)
        Serial.write(slots + i * SNIFF_SLOT, snap.lens[i]);
}

static void report_sources(uint32_t now)
{
    sniff_src_t copy[SNIFF_MAX_SRC];
    portENTER_CRITICAL(&mux);
    memcpy(copy, srcs, sizeof(copy));
    for (int i = 0; i < SNIFF_MAX_SRC; i++) {
        sniff_src_clear_counts(&srcs[i]);
        srcs[i].announce = 0;
    }
    portEXIT_CRITICAL(&mux);
    for (int i = 0; i < SNIFF_MAX_SRC; i++) {
        const sniff_src_t &s = copy[i];
        if (!s.used)
            continue;
        char m[18];
        fmt_mac(m, s.mac);
        if (s.announce & SNIFF_ANN_NEW)
            Serial.printf("I source new src=%s ch=%d known=%d\n", m, s.ch, is_known(s.mac));
        if (s.announce & SNIFF_ANN_CONFIRMED)
            Serial.printf("I source confirmed src=%s ch=%d known=%d (whole frame heard)\n", m, s.ch,
                          is_known(s.mac));
        if (now - s.last_ms > SRC_REPORT_MS)
            continue;
        Serial.printf("D src=%s ch=%d known=%d conf=%d idle_ms=%u frames=%u vid=%u vid_bytes=%u "
                      "fdone=%u fabandon=%u seq_new=%u seq_gap=%u seq_dup=%u rssi=%d\n",
                      m, s.ch, is_known(s.mac), s.confirmed, (unsigned)(now - s.last_ms), s.frames,
                      s.vid, s.vid_bytes, s.fdone, s.fabandon, s.seq_new, s.seq_gap, s.seq_dup,
                      s.rssi_n ? (int)(s.rssi_sum / (int32_t)s.rssi_n) : 0);
    }
}

void loop()
{
    static char line[32];
    static int ll = 0;
    static uint32_t last_hop = 0, last_stats = 0, t0 = millis();

    while (Serial.available()) {
        char c = Serial.read();
        if (c == '\n' || c == '\r') {
            if (ll) { line[ll] = 0; handle_command(line); ll = 0; }
        } else if (ll < (int)sizeof(line) - 1) {
            line[ll++] = c;
        }
    }

    uint32_t now = millis();
    if (!manual) {
        if (!locked && seen_video) {
            locked = true;
            Serial.printf("I channel locked ch=%d (video)\n", cur_ch);
        } else if (!locked && now - last_hop >= HOP_MS) {
            last_hop = now;
            set_channel(cur_ch % 13 + 1);
        } else if (locked && now - last_vid_ms > LOST_MS) {
            locked = false;
            Serial.printf("I video lost on ch=%d, rescanning\n", cur_ch);
        }
    }
    seen_video = 0;

    if (now - last_stats >= 1000) {
        last_stats = now;
        Stats s;
        uint32_t seq_new = 0, seq_gap = 0, seq_dup = 0;
        int nsrc = 0, nconf = 0;
        portENTER_CRITICAL(&mux);
        s = st;
        reset_stats();
        for (int i = 0; i < SNIFF_MAX_SRC; i++) {
            if (!srcs[i].used || now - srcs[i].last_ms > SRC_REPORT_MS)
                continue;
            nsrc++;
            nconf += srcs[i].confirmed;
            seq_new += srcs[i].seq_new;
            seq_gap += srcs[i].seq_gap;
            seq_dup += srcs[i].seq_dup;
        }
        portEXIT_CRITICAL(&mux);
        int avg = s.data ? s.rssi_sum / (int)s.data : 0;
        Serial.printf("S t=%u ch=%d lock=%d srcs=%d conf=%d all=%u drone=%u bcn=%u data=%u retry=%u ht=%u nonht=%u "
                      "mcs=%u,%u,%u,%u,%u,%u,%u,%u mcs_hi=%u sgi=%u ldpc=%u cwb40=%u agg=%u "
                      "rssi=%d rssi_min=%d rssi_max=%d trunc=%u vid=%u vid_bytes=%u status=%u "
                      "other_udp=%u bad_vid=%u seq_new=%u seq_gap=%u seq_dup=%u fdone=%u fabandon=%u "
                      "prot=%u heap=%u\n",
                      (unsigned)((now - t0) / 1000), cur_ch, locked ? 1 : 0, nsrc, nconf, s.all, s.drone,
                      s.beacons, s.data, s.retry, s.ht, s.nonht, s.mcs[0], s.mcs[1], s.mcs[2], s.mcs[3],
                      s.mcs[4], s.mcs[5], s.mcs[6], s.mcs[7], s.mcs_hi, s.sgi, s.ldpc, s.cwb40, s.agg, avg,
                      s.data ? s.rssi_min : 0, s.data ? s.rssi_max : 0, s.trunc, s.vid, s.vid_bytes,
                      s.status, s.other_udp, s.bad_vid, seq_new, seq_gap, seq_dup, s.fdone,
                      s.fabandon, s.prot, (unsigned)ESP.getFreeHeap());
        report_sources(now);
    }

    if (snap_state == 2) {
        __sync_synchronize();
        send_snapshot();
        snap_restart(-1);
        snap_state = snaps_on ? 1 : 0;
    }
    delay(5);
}
