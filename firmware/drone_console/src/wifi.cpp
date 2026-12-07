// Wi-Fi promiscuous sniffer implementation. Adapted from firmware/esp32_sniffer/
// src/main.cpp (payload-only '@@' detection, source tracking, snapshots), with the
// text serial output replaced by the binary console protocol and non-video UDP
// forwarded as WIFI_PKT. Receive only: WIFI_MODE_NULL + promiscuous, no STA, no TX.
#include "wifi.h"
#include "sniff.h"
#include "proto.h"
#include "link.h"
#include "nrf.h"
#include "select.h"
#include "stage.h"
#include <Arduino.h>
#include "esp_event.h"
#include "esp_wifi.h"
#include "nvs_flash.h"

#define HOP_MS 200
// A partial frame is only released when nothing is being sent and the sender has been
// idle this long (stage.h); frames are collected while another one is being sent.
#define PARTIAL_AFTER_MS 120
// Packet-loss diagnostics and receive-buffer tuning (see docs/KNOWLEDGE.md §9, 2026-11-17).
// Set either to 0 to get the previous behaviour.
#ifndef SNIFF_COUNT_FCSFAIL
#define SNIFF_COUNT_FCSFAIL 1                // also deliver bad-FCS frames, only to count them
#endif
#ifndef SNIFF_RX_BUFS
#define SNIFF_RX_BUFS 1                      // more static RX buffers for the drone's A-MPDU bursts
#endif
#define STAGE_CHUNKS 4                       // 4 x 16 slots x 1400 B = 89.6 KB video pool (6 = 134 KB left
                                             // Wi-Fi init out of memory on hardware: ESP_ERR_NO_MEM, 0 frames)
#define LOST_MS 5000
#define SNAP_IDLE_MS 1000
#define SRC_REPORT_MS 10000
#define WIFI_PKT_MAX_PAYLOAD 256
#define WIFI_PKT_PER_SEC 200                 // cap forwarded non-video packets/sec

static const char *ssid_prefix = "WE FONE FPV";
static uint8_t known_mac[6] = { 0x78, 0x53, 0xd9, 0x7a, 0xd1, 0x29 };

static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static Link *g_link = nullptr;

struct Stats {
    uint32_t all, drone, beacons, data, retry, vid, vid_bytes, fdone, fabandon;
    uint32_t seq_new, seq_gap, wifi_pkts, wifi_drop, video_sent;
    uint32_t fcs_fail;                       // bad-FCS frames whose transmitter is a video source
    int32_t rssi_sum;
    int rssi_min, rssi_max;
};
static Stats st;
static sniff_src_t srcs[SNIFF_MAX_SRC];
static sel_t sel;                            // the pinned drone (select.h), under mux

static volatile int cur_ch = 1;
static volatile bool locked = false, manual = false;
static volatile int seen_video = 0;
static volatile uint32_t last_vid_ms = 0;
static int wifi_pkt_budget = WIFI_PKT_PER_SEC;

// video staging (stage.h): two frames in a slot pool, all access under mux except the
// payload bytes of the frame being sent, which only loop() touches.
static stage_t stg;
static bool stage_ok = false;                // the pool was allocated
static volatile bool stage_hold = false;     // selftest is filling the stage: rx_cb keeps out
static int snap_src = -1;
static uint8_t snap_mac[6];
static bool snaps_on = true;
static uint16_t frame_id = 0;
static uint32_t diag_checks, diag_idle;      // mid-frame serial checks / line found idle

uint32_t wifi::loop_max_ms = 0;

static void reset_stats() { memset(&st, 0, sizeof(st)); st.rssi_min = 127; st.rssi_max = -127; }
static bool is_known(const uint8_t *m) { return memcmp(m, known_mac, 6) == 0; }

// Call under mux. Forget the video source; its half-collected frame is dropped.
static void snap_restart(int idx)
{
    if (stage_ok)
        stage_drop_collecting(&stg);
    snap_src = idx;
    if (idx >= 0)
        memcpy(snap_mac, srcs[idx].mac, 6);
}

// Call under mux. Video comes from one source at a time: another source only takes
// over once the current one has been quiet for SNAP_IDLE_MS.
static void store_snapshot(int idx, const sniff_vid_t &v, uint32_t now)
{
    if (snap_src != idx) {
        bool alive = snap_src >= 0 && srcs[snap_src].used &&
                     memcmp(srcs[snap_src].mac, snap_mac, 6) == 0 &&
                     now - srcs[snap_src].last_ms < SNAP_IDLE_MS;
        if (alive)
            return;
        snap_restart(idx);
    }
    stage_feed(&stg, snap_mac, v.ctr, v.cnt, v.idx, v.payload, v.plen, now, PARTIAL_AFTER_MS);
}

// Forward one overheard non-video UDP packet as WIFI_PKT (called from rx_cb).
static void forward_wifi_pkt(const sniff_pkt_t &p, const wifi_pkt_rx_ctrl_t &rc)
{
    int plen = p.udp_len;
    if (plen < 0) plen = 0;
    if (plen > WIFI_PKT_MAX_PAYLOAD) plen = WIFI_PKT_MAX_PAYLOAD;
    uint8_t buf[40 + WIFI_PKT_MAX_PAYLOAD];
    uint32_t t = millis();
    memcpy(buf, &t, 4);
    buf[4] = (uint8_t)cur_ch;
    buf[5] = (int8_t)rc.rssi;
    buf[6] = (uint8_t)((p.retry ? 0x01 : 0) | (p.truncated ? 0x08 : 0));
    buf[7] = (uint8_t)p.ds;
    uint16_t seq = p.seq < 0 ? 0 : (uint16_t)p.seq;
    memcpy(buf + 8, &seq, 2);
    memcpy(buf + 10, p.ra ? p.ra : known_mac, 6);
    memcpy(buf + 16, p.ta, 6);
    memcpy(buf + 22, p.a3 ? p.a3 : known_mac, 6);
    memcpy(buf + 28, p.src_ip ? p.src_ip : (const uint8_t *)"\0\0\0\0", 4);
    memcpy(buf + 32, p.dst_ip ? p.dst_ip : (const uint8_t *)"\0\0\0\0", 4);
    uint16_t sp = p.udp_sport < 0 ? 0 : (uint16_t)p.udp_sport;
    uint16_t dp = p.udp_dport < 0 ? 0 : (uint16_t)p.udp_dport;
    memcpy(buf + 36, &sp, 2);
    memcpy(buf + 38, &dp, 2);
    if (plen > 0)
        memcpy(buf + 40, p.udp, plen);
    if (g_link)
        g_link->send(PROTO_WIFI_PKT, buf, 40 + plen);
    st.wifi_pkts++;
}

static void count_phy(const wifi_pkt_rx_ctrl_t &rc, sniff_src_t *s)
{
    st.rssi_sum += rc.rssi;
    if (rc.rssi < st.rssi_min) st.rssi_min = rc.rssi;
    if (rc.rssi > st.rssi_max) st.rssi_max = rc.rssi;
    s->rssi_sum += rc.rssi;
    s->rssi_n++;
}

static void rx_cb(void *buf, wifi_promiscuous_pkt_type_t type)
{
    (void)type;
    const wifi_promiscuous_pkt_t *pk = (const wifi_promiscuous_pkt_t *)buf;
    const wifi_pkt_rx_ctrl_t &rc = pk->rx_ctrl;
    uint32_t now = millis();
#if SNIFF_COUNT_FCSFAIL
    if (rc.rx_state != 0) {
        // A frame that failed its checksum: nothing in it can be trusted, but if its
        // transmitter address still reads as one of our video sources it tells us the
        // packet reached the radio and was corrupted, rather than never being heard.
        if (rc.sig_len >= 16) {
            portENTER_CRITICAL(&mux);
            if (sniff_src_find(srcs, pk->payload + 10))
                st.fcs_fail++;
            portEXIT_CRITICAL(&mux);
        }
        return;
    }
#endif
    sniff_pkt_t p;
    int kind = sniff_parse(pk->payload, rc.sig_len, ssid_prefix, &p);

    portENTER_CRITICAL(&mux);
    st.all++;
    if (kind == SNIFF_BEACON) {
        if (p.ssid_match)
            memcpy(known_mac, p.bssid, 6);
        sniff_src_t *s = sniff_src_find(srcs, p.bssid);
        if (s) { s->frames++; s->last_ms = now; s->tsf_s = p.tsf_s; st.drone++; st.beacons++; }
        portEXIT_CRITICAL(&mux);
        return;
    }
    if (kind != SNIFF_DATA || p.prot) {
        portEXIT_CRITICAL(&mux);
        return;
    }
    portEXIT_CRITICAL(&mux);

    sniff_vid_t v;
    bool is_vid = p.udp_dport >= 0 && sniff_video(p.udp, p.udp_len, &v) == 0;
    int idx = -1;

    bool mine = false;                       // video from the selected (or first) drone
    portENTER_CRITICAL(&mux);
    sniff_src_t *s = sniff_src_find(srcs, p.ta);
    if (!s && is_vid) {
        s = sniff_src_add(srcs, p.ta, cur_ch, now);
        if (s - srcs == snap_src)
            snap_restart(-1);                // the slot was reused for a new MAC
    }
    if (s) {
        idx = s - srcs;
        s->frames++;
        s->last_ms = now;
        st.drone++;
        st.data++;
        st.retry += p.retry;
        count_phy(rc, s);
        sniff_src_seq_frame(s, p.seq, p.tid, is_vid);
        if (is_vid) {
            s->ch = rc.channel ? (int)rc.channel : cur_ch;
            st.vid++;
            st.vid_bytes += v.plen;
            int f = sniff_src_video(s, &v);
            if (f & SNIFF_COMPLETED) st.fdone++;
            if (f & SNIFF_ABANDONED) st.fabandon++;
        }
    }
    // The radio's own channel (cur_ch may already name the next channel mid-hop).
    int rx_ch = rc.channel ? (int)rc.channel : cur_ch;
    if (is_vid && s)
        mine = sel_video(&sel, p.ta, s->confirmed, scan_alive(), rx_ch, now);
    // Before anything is selected, any video counts for the channel lock (as before);
    // once a drone is pinned, only its video does.
    bool lock_video = is_vid && (mine || !sel.has);
    // Forward overheard non-video UDP (control/status/acks) up to the per-second cap,
    // only if it involves the selected drone.
    bool udp_other = !is_vid && p.udp_dport >= 0;
    bool forward = udp_other && wifi_pkt_budget > 0 && sel_wifi_ok(&sel, p.ra, p.ta, p.a3);
    if (forward) wifi_pkt_budget--;
    else if (udp_other && wifi_pkt_budget <= 0) st.wifi_drop++;
    if (mine && s->confirmed && stage_ok && snaps_on && !stage_hold)
        store_snapshot(idx, v, now);
    portEXIT_CRITICAL(&mux);

    if (forward)
        forward_wifi_pkt(p, rc);
    if (lock_video) { seen_video = 1; last_vid_ms = now; }
}

static void tune_channel(int ch)
{
    cur_ch = ch;
    esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE);
}

void wifi::begin(Link *link)
{
    g_link = link;
    reset_stats();
    // Video pool: several 22 KB chunks instead of one large block. Two chunks is the
    // least that holds one frame; with fewer than asked for, big frames may not fit twice.
    static uint8_t *chunks[STAGE_CHUNKS];
    int nchunks = 0;
    while (nchunks < STAGE_CHUNKS &&
           (chunks[nchunks] = (uint8_t *)malloc(STAGE_CHUNK_SLOTS * STAGE_SLOT)) != nullptr)
        nchunks++;
    if (nchunks >= 4) {
        stage_init(&stg, chunks, nchunks, millis());
        stage_ok = true;
        if (nchunks < STAGE_CHUNKS && link) link->log(1, "video pool smaller than planned");
    } else {
        snaps_on = false;
        if (link) link->log(1, "video buffer alloc failed");
    }
    nvs_flash_init();
    esp_event_loop_create_default();
    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
#if SNIFF_RX_BUFS
    // The drone sends each video frame as back-to-back A-MPDU subframes (~0.2 ms apart);
    // the default 10 static RX buffers leave little slack if the Wi-Fi task is late.
    cfg.static_rx_buf_num = 16;
    if (esp_wifi_init(&cfg) != ESP_OK) {
        wifi_init_config_t def = WIFI_INIT_CONFIG_DEFAULT();
        esp_wifi_init(&def);
        if (link) link->log(1, "wifi init: larger RX buffers refused, using defaults");
    }
#else
    esp_wifi_init(&cfg);
#endif
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    esp_wifi_set_mode(WIFI_MODE_NULL);       // never a station; receive only
    esp_wifi_start();
    wifi_promiscuous_filter_t f = { .filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT | WIFI_PROMIS_FILTER_MASK_DATA
#if SNIFF_COUNT_FCSFAIL
                                                   | WIFI_PROMIS_FILTER_MASK_FCSFAIL
#endif
    };
    esp_wifi_set_promiscuous_filter(&f);
    esp_wifi_set_promiscuous_rx_cb(rx_cb);
    esp_wifi_set_promiscuous(true);
    sel_init(&sel);
    tune_channel(1);
}

// Video is sent a message at a time so a ~55 KB frame never blocks loop(): each call
// writes only what fits in the Serial TX buffer and resumes on the next pass, so the
// small-message queue (stats/nRF/Wi-Fi/acks) is drained between parts. The frame being
// sent belongs to the sender until stage_sent(); rx_cb collects the next one meanwhile.
static stage_frame_t *vs_f = nullptr;        // frame being sent (taken from the stage)
static int vs_idx = 0;                       // next message: part idx, send_cnt = END
static int vs_wn = 0;                        // bytes framed in vs_wire, not yet written
static uint32_t vs_total, vs_sum;
static uint8_t vs_wire[PROTO_MAX_WIRE];
static uint8_t vs_body[PROTO_MAX_BODY + 8];

// Stop sending and give the frame back. Call with mux NOT held.
static void send_video_abort()
{
    portENTER_CRITICAL(&mux);
    if (vs_f)
        stage_sent(&stg, millis());
    portEXIT_CRITICAL(&mux);
    vs_f = nullptr;
    vs_wn = 0;
}

// Returns true once the whole frame (parts + VIDEO_END) has been written.
static bool send_video_step(Link *link)
{
    for (;;) {
        if (vs_wn == 0) {
            if (vs_idx < vs_f->send_cnt) {
                static uint8_t part[3 + STAGE_SLOT];
                const uint8_t *pd = stage_ptr(&stg, vs_f->slot[vs_idx]);
                int len = vs_f->lens[vs_idx];
                part[0] = (uint8_t)(frame_id & 0xFF);
                part[1] = (uint8_t)(frame_id >> 8);
                part[2] = (uint8_t)vs_idx;
                memcpy(part + 3, pd, len);
                vs_wn = proto_frame_buf(PROTO_VIDEO_PART, 0, part, 3 + len, vs_wire, vs_body);
                vs_total += len;
                for (int j = 0; j < len; j++) vs_sum += pd[j];
            } else {
                uint8_t end[20];
                memcpy(end, &frame_id, 2);
                memcpy(end + 2, vs_f->mac, 6);
                end[8] = (uint8_t)vs_f->ctr;
                end[9] = (uint8_t)vs_f->cnt;
                end[10] = (uint8_t)vs_f->send_cnt;
                end[11] = (uint8_t)(vs_f->partial ? 0x01 : 0);
                memcpy(end + 12, &vs_total, 4);
                memcpy(end + 16, &vs_sum, 4);
                vs_wn = proto_frame_buf(PROTO_VIDEO_END, 0, end, 20, vs_wire, vs_body);
            }
        }
        int room = link->txRoom();
        if (vs_idx > 0) {                    // mid-frame: an idle line here is lost bandwidth
            diag_checks++;
            if (link->lineIdle()) diag_idle++;
        }
        if (room < vs_wn)
            return false;                    // no room: resume on the next loop pass
        link->write(vs_wire, vs_wn);
        vs_wn = 0;
        if (vs_idx++ == vs_f->send_cnt) {
            st.video_sent++;
            return true;
        }
    }
}

void wifi::loop(Link *link)
{
    uint32_t now = millis();
    portENTER_CRITICAL(&mux);
    int became_lost = sel_tick(&sel, now);
    bool sel_lost = sel.has && sel.lost;
    int sel_ch = sel.ch;
    uint32_t sel_last = sel.last_ms;
    portEXIT_CRITICAL(&mux);
    if (became_lost)
        link->log(0, "selected source lost");

    if (!manual && sel_lost) {
        // Never take another drone: wait on its channel. U3's reports retune us
        // (on_scan); without a scanner, step through channels after 10 s more.
        static uint32_t last_hop = 0;
        locked = true;
        if (!scan_alive() && now - sel_last > SEL_LOST_MS + 10000) {
            if (now - last_hop >= HOP_MS) { last_hop = now; tune_channel(cur_ch % 13 + 1); }
        } else if (sel_ch >= 1 && sel_ch <= 13 && cur_ch != sel_ch) {
            tune_channel(sel_ch);
        }
    } else if (!manual) {
        static uint32_t last_hop = 0;
        if (!locked && seen_video) {
            locked = true;
            link->log(0, "locked (video)");
        } else if (!locked && now - last_hop >= HOP_MS) {
            last_hop = now;
            tune_channel(cur_ch % 13 + 1);
        } else if (locked && now - last_vid_ms > LOST_MS) {
            locked = false;
            link->log(0, "video lost, rescanning");
        }
    }
    seen_video = 0;

    // Continue sending a staged video frame with whatever Serial TX room is left after
    // link.pump() drained the small messages this loop.
    if (stage_ok) {
        if (!vs_f) {
            portENTER_CRITICAL(&mux);
            vs_f = stage_take(&stg);
            portEXIT_CRITICAL(&mux);
            if (vs_f) {
                stage_hold = false;          // a selftest frame is safely with the sender
                frame_id++;
                vs_idx = 0;
                vs_wn = 0;
                vs_total = vs_sum = 0;
            }
        }
        if (vs_f && send_video_step(link)) {
            portENTER_CRITICAL(&mux);
            stage_sent(&stg, millis());
            portEXIT_CRITICAL(&mux);
            vs_f = nullptr;
        }
    }
}

static void put_u16(uint8_t *p, int off, uint16_t v) { memcpy(p + off, &v, 2); }
static void put_u32(uint8_t *p, int off, uint32_t v) { memcpy(p + off, &v, 4); }

void wifi::second(Link *link, Nrf *nrf, uint32_t t0_ms)
{
    Stats s;
    sniff_src_t copy[SNIFF_MAX_SRC];
    int nsrc = 0, nconf = 0;
    uint32_t seq_new = 0, seq_gap = 0;
    uint32_t now = millis();

    portENTER_CRITICAL(&mux);
    s = st;
    reset_stats();
    wifi_pkt_budget = WIFI_PKT_PER_SEC;
    memcpy(copy, srcs, sizeof(copy));
    sel_t sc_sel = sel;
    for (int i = 0; i < SNIFF_MAX_SRC; i++) {
        if (srcs[i].used && now - srcs[i].last_ms <= SRC_REPORT_MS) {
            nsrc++;
            nconf += srcs[i].confirmed;
            seq_new += srcs[i].seq_new;
            seq_gap += srcs[i].seq_gap;
        }
        sniff_src_clear_counts(&srcs[i]);
        srcs[i].announce = 0;
    }
    portEXIT_CRITICAL(&mux);

    uint8_t p[60];
    memset(p, 0, sizeof(p));
    put_u32(p, 0, (now - t0_ms) / 1000);
    p[4] = (uint8_t)cur_ch;
    p[5] = manual ? 2 : (sc_sel.has && sc_sel.lost) ? 4 : (locked ? 1 : 0);
    p[6] = (uint8_t)nsrc;
    p[7] = (uint8_t)nconf;
    put_u32(p, 8, s.drone);
    put_u32(p, 12, s.data);
    put_u32(p, 16, s.vid);
    put_u32(p, 20, s.vid_bytes);
    int avg = s.data ? s.rssi_sum / (int)s.data : 0;
    p[24] = (int8_t)avg;
    p[25] = (int8_t)(s.data ? s.rssi_min : 0);
    p[26] = (int8_t)(s.data ? s.rssi_max : 0);
    p[27] = (uint8_t)(nrf ? nrf->channel() : 0);
    put_u16(p, 28, (uint16_t)s.fdone);
    put_u16(p, 30, (uint16_t)s.fabandon);
    put_u32(p, 32, seq_new);
    put_u32(p, 36, seq_gap);
    put_u16(p, 40, (uint16_t)s.wifi_pkts);
    put_u16(p, 42, (uint16_t)s.wifi_drop);
    put_u16(p, 44, (uint16_t)(nrf ? nrf->takePkts() : 0));
    put_u16(p, 46, (uint16_t)(nrf ? nrf->takeValid() : 0));
    put_u16(p, 48, (uint16_t)link->drops());
    put_u16(p, 50, (uint16_t)s.video_sent);
    put_u32(p, 52, ESP.getFreeHeap());
    put_u16(p, 56, (uint16_t)(s.retry > 0xFFFF ? 0xFFFF : s.retry));
    put_u16(p, 58, (uint16_t)(s.fcs_fail > 0xFFFF ? 0xFFFF : s.fcs_fail));
    link->send(PROTO_STATS, p, 60);

    // Serial throughput diagnostics, every 5 s while video is going out: how often the
    // UART was found idle in the middle of a frame, the longest loop() pass, and packets
    // dropped because the video pool was full.
    static uint32_t diag_n = 0, last_pool_full = 0;
    if (++diag_n % 5 == 0 && diag_checks > 0) {
        char msg[96];
        portENTER_CRITICAL(&mux);
        uint32_t pf = stg.pool_full;
        portEXIT_CRITICAL(&mux);
        snprintf(msg, sizeof(msg), "tx diag: line idle %u/%u mid-frame checks, loop max %u ms, pool full %u",
                 (unsigned)diag_idle, (unsigned)diag_checks, (unsigned)wifi::loop_max_ms, (unsigned)(pf - last_pool_full));
        link->log(0, msg);
        last_pool_full = pf;
        diag_checks = diag_idle = 0;
        wifi::loop_max_ms = 0;
    }

    bool sel_sent = false;
    for (int i = 0; i < SNIFF_MAX_SRC; i++) {
        const sniff_src_t &sc = copy[i];
        if (!sc.used || now - sc.last_ms > SRC_REPORT_MS)
            continue;
        bool is_sel = sel_is(&sc_sel, sc.mac);
        if (sc_sel.has && !is_sel)
            continue;                        // pinned: other drones aren't reported
        sel_sent |= is_sel;
        uint8_t sp[25];
        memcpy(sp, sc.mac, 6);
        sp[6] = (uint8_t)sc.ch;
        sp[7] = (uint8_t)((is_known(sc.mac) ? 0x01 : 0) | (sc.confirmed ? 0x02 : 0) |
                          (sc.announce & SNIFF_ANN_NEW ? 0x04 : 0) |
                          (sc.announce & SNIFF_ANN_CONFIRMED ? 0x08 : 0) |
                          (is_sel ? 0x10 : 0) | (is_sel && sc_sel.lost ? 0x20 : 0));
        put_u16(sp, 8, (uint16_t)(now - sc.last_ms));
        put_u16(sp, 10, (uint16_t)sc.vid);
        put_u16(sp, 12, (uint16_t)sc.fdone);
        put_u16(sp, 14, (uint16_t)sc.fabandon);
        put_u16(sp, 16, (uint16_t)sc.seq_new);
        put_u16(sp, 18, (uint16_t)sc.seq_gap);
        sp[20] = (int8_t)(sc.rssi_n ? (int)(sc.rssi_sum / (int32_t)sc.rssi_n) : 0);
        put_u32(sp, 21, sc.tsf_s);           // beacon timestamp: seconds since the drone's AP started
        link->send(PROTO_SOURCE, sp, 25);
    }
    if (sc_sel.has && !sel_sent) {
        // The selected drone isn't in the source table (lost, or picked from a scan
        // report before U2 heard it): still report it so the host keeps the selection.
        uint8_t sp[25];
        memset(sp, 0, sizeof(sp));
        memcpy(sp, sc_sel.mac, 6);
        sp[6] = (uint8_t)sc_sel.ch;
        sp[7] = (uint8_t)((is_known(sc_sel.mac) ? 0x01 : 0) | 0x10 | (sc_sel.lost ? 0x20 : 0));
        uint32_t idle = now - sc_sel.last_ms;
        put_u16(sp, 8, (uint16_t)(idle > 0xFFFF ? 0xFFFF : idle));
        link->send(PROTO_SOURCE, sp, 25);
    }
}

void wifi::set_channel(int ch)
{
    if (ch >= 1 && ch <= 13) { manual = true; locked = true; tune_channel(ch); }
    else { manual = false; locked = false; }
}

void wifi::select(const uint8_t mac[6], int ch)
{
    portENTER_CRITICAL(&mux);
    sel_set(&sel, mac, ch, millis());
    bool has = sel.has;
    snap_restart(-1);                        // drop a half-collected frame from the old drone
    portEXIT_CRITICAL(&mux);
    if (manual)
        return;
    if (has && ch >= 1 && ch <= 13) { tune_channel(ch); locked = true; last_vid_ms = millis(); }
    else locked = false;                    // search: only the pinned MAC (or any, if cleared) locks
}

void wifi::on_scan(const uint8_t mac[6], int ch, bool idle)
{
    portENTER_CRITICAL(&mux);
    // A drone that only beacons (no video) is listed but never auto-selected, and it
    // can't move a live selection: only the user picks it.
    int to = 0;
    if (!idle || (sel_is(&sel, mac) && sel.lost))
        to = sel_scan(&sel, mac, ch, cur_ch, manual, millis());
    portEXIT_CRITICAL(&mux);
    if (to) { tune_channel(to); locked = true; last_vid_ms = millis(); }
}

void wifi::set_snaps(bool on)
{
    snaps_on = on;
    if (!stage_ok) return;
    send_video_abort();
    portENTER_CRITICAL(&mux);
    stage_reset(&stg, on ? 1 : 0, millis());
    snap_src = -1;
    portEXIT_CRITICAL(&mux);
}

void wifi::clear_labels()
{
    portENTER_CRITICAL(&mux);
    ssid_prefix = nullptr;
    memset(known_mac, 0, 6);
    portEXIT_CRITICAL(&mux);
}

void wifi::selftest(int cnt)
{
    if (!stage_ok) return;
    if (cnt < 1 || cnt > STAGE_MAX_PKTS) cnt = 44;
    static const uint8_t zero_mac[6] = {0};
    static uint8_t pkt[STAGE_SLOT + 10];
    const int plen = 1390, total = plen + 10;
    stage_hold = true;                       // keep rx_cb out while the synthetic frame goes in
    send_video_abort();
    portENTER_CRITICAL(&mux);
    stage_reset(&stg, 1, millis());
    snap_src = -1;
    portEXIT_CRITICAL(&mux);
    for (int idx = 0; idx < cnt; idx++) {
        uint8_t hdr[8] = { '@', '@', 200, 0, (uint8_t)cnt, (uint8_t)idx,
                           (uint8_t)(total & 0xff), (uint8_t)(total >> 8) };
        memcpy(pkt, hdr, 8);
        for (int i = 0; i < plen; i++)
            pkt[8 + i] = (uint8_t)((uint32_t)(idx * plen + i) * 31 + 7);
        pkt[8 + plen] = '#';
        pkt[9 + plen] = '#';
        sniff_vid_t v;
        if (sniff_video(pkt, total, &v) == 0) {
            portENTER_CRITICAL(&mux);
            stage_feed(&stg, zero_mac, v.ctr, v.cnt, v.idx, v.payload, v.plen, millis(), 0xFFFFFFFFu);
            portEXIT_CRITICAL(&mux);
        }
    }
    portENTER_CRITICAL(&mux);
    stage_hold = stg.rdy >= 0;               // released when the sender takes the frame
    portEXIT_CRITICAL(&mux);
}
