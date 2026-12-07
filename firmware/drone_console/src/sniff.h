// Pure-C 802.11 / IPv4 / UDP / '@@' video parsing for the ESP32 sniffer.
// No ESP-IDF dependencies, so test/test_sniff.c can compile it with gcc.
// Frame layouts: docs/KNOWLEDGE.md §3 (video) and §9 (on-air format).
#pragma once
#include <stdint.h>
#include <string.h>

#define SNIFF_MAX_PKTS 64    // '@@' packets per frame we can track (frames are ~43)
#define SNIFF_SLOT 1400      // max '@@' payload bytes per packet (packet max is 1400 incl. 10-byte framing)

enum { SNIFF_OTHER = 0, SNIFF_BEACON = 1, SNIFF_DATA = 2 };

typedef struct {
    int kind;
    // beacon
    const uint8_t *bssid;    // addr3
    int ssid_match;          // SSID starts with the wanted prefix (never, if the prefix is NULL)
    int beacon_ch;           // DS Parameter Set channel, 0 if absent
    const uint8_t *ssid;     // SSID element body (not terminated), NULL if absent
    int ssid_len;
    uint32_t tsf_s;          // beacon timestamp (TSF) in seconds = time since the AP started
    // data frame, any direction and any sender
    const uint8_t *ta;       // transmitter address (addr2): the device that sent it
    const uint8_t *ra;       // receiver address (addr1)
    const uint8_t *a3;       // address 3 (BSSID for the common ToDS/FromDS cases)
    int ds;                  // DS bits: 0 IBSS, 1 ToDS (client), 2 FromDS (AP), 3 WDS
    int prot;                // Protected bit: body encrypted, nothing to parse
    int retry;
    int seq;                 // 802.11 sequence number
    int tid;                 // QoS TID (each TID has its own sequence counter), -1 if not QoS
    int udp_dport;           // -1 unless IPv4/UDP
    int udp_sport;           // -1 unless IPv4/UDP
    const uint8_t *src_ip;   // IPv4 source (4 bytes), NULL unless IPv4/UDP
    const uint8_t *dst_ip;   // IPv4 destination (4 bytes), NULL unless IPv4/UDP
    const uint8_t *udp;      // UDP payload
    int udp_len;             // bytes of UDP payload available in the buffer
    int truncated;           // buffer shorter than the IP total length
} sniff_pkt_t;

// len = rx_ctrl.sig_len (includes the 4-byte FCS, so it is an upper bound).
// Data frames are returned whoever sent them: detection is by payload
// (sniff_video), not by address or SSID.
static inline int sniff_parse(const uint8_t *b, int len, const char *ssid_prefix, sniff_pkt_t *p)
{
    memset(p, 0, sizeof(*p));
    p->udp_dport = -1;
    p->udp_sport = -1;
    p->seq = -1;
    p->tid = -1;
    if (len < 24)
        return p->kind = SNIFF_OTHER;
    uint8_t fc0 = b[0], fc1 = b[1];
    int type = (fc0 >> 2) & 3, sub = fc0 >> 4;

    if (type == 0 && sub == 8) {                 // beacon
        p->bssid = b + 16;
        if (len >= 32) {
            uint64_t tsf = 0;
            for (int k = 7; k >= 0; k--)
                tsf = (tsf << 8) | b[24 + k];
            tsf /= 1000000u;
            p->tsf_s = tsf > 0xFFFFFFFFu ? 0xFFFFFFFFu : (uint32_t)tsf;
        }
        size_t plen = ssid_prefix ? strlen(ssid_prefix) : 0;
        for (int i = 36; i + 2 <= len;) {
            int id = b[i], l = b[i + 1];
            if (i + 2 + l > len)
                break;
            if (id == 0 && !p->ssid && l <= 32) {
                p->ssid = b + i + 2;
                p->ssid_len = l;
            }
            if (id == 0 && plen && (size_t)l >= plen && memcmp(b + i + 2, ssid_prefix, plen) == 0)
                p->ssid_match = 1;
            if (id == 3 && l == 1)
                p->beacon_ch = b[i + 2];
            i += 2 + l;
        }
        return p->kind = SNIFF_BEACON;
    }
    if (type != 2)
        return p->kind = SNIFF_OTHER;

    p->kind = SNIFF_DATA;
    p->ra = b + 4;                               // addr1
    p->ta = b + 10;                              // addr2
    p->a3 = b + 16;                              // addr3
    p->ds = fc1 & 3;
    p->prot = (fc1 >> 6) & 1;
    p->retry = (fc1 >> 3) & 1;
    p->seq = (b[22] | (b[23] << 8)) >> 4;
    if (p->prot || sub & 4)                      // protected, or null (no body)
        return p->kind;
    int h = p->ds == 3 ? 30 : 24;                // WDS frames carry addr4
    if (sub & 8) {                               // QoS data
        if (len >= h + 2)
            p->tid = b[h] & 0x0F;
        h += 2;
        if (fc1 & 0x80)                          // +HT Control
            h += 4;
    }
    static const uint8_t snap_ipv4[8] = {0xaa, 0xaa, 0x03, 0, 0, 0, 0x08, 0x00};
    int ip = h + 8;
    if (len < ip + 20 || memcmp(b + h, snap_ipv4, 8) != 0 || (b[ip] >> 4) != 4)
        return p->kind;
    int ihl = (b[ip] & 15) * 4;
    int tot = (b[ip + 2] << 8) | b[ip + 3];
    int udp = ip + ihl;
    if (b[ip + 9] != 17 || len < udp + 8)
        return p->kind;
    p->src_ip = b + ip + 12;
    p->dst_ip = b + ip + 16;
    p->udp_sport = (b[udp] << 8) | b[udp + 1];
    p->udp_dport = (b[udp + 2] << 8) | b[udp + 3];
    int ulen = ((b[udp + 4] << 8) | b[udp + 5]) - 8;
    p->truncated = ip + tot > len;
    p->udp = b + udp + 8;
    p->udp_len = ulen;
    if (udp + 8 + ulen > len)
        p->udp_len = len - (udp + 8);
    if (p->udp_len < 0)
        p->udp_len = 0;
    return p->kind;
}

// '@@' video packet header. Returns 0 if valid, -1 if malformed or cut short.
typedef struct {
    int ctr, cnt, idx;
    const uint8_t *payload;
    int plen;
} sniff_vid_t;

static inline int sniff_video(const uint8_t *u, int len, sniff_vid_t *v)
{
    if (len < 10 || u[0] != '@' || u[1] != '@')
        return -1;
    int total = u[6] | (u[7] << 8);
    if (total < 10 || total > len || u[total - 2] != '#' || u[total - 1] != '#')
        return -1;
    v->ctr = u[2];
    v->cnt = u[4];
    v->idx = u[5];
    if (v->cnt < 1 || v->cnt > SNIFF_MAX_PKTS || v->idx >= v->cnt || total - 10 > SNIFF_SLOT)
        return -1;
    v->payload = u + 8;
    v->plen = total - 10;
    return 0;
}

static inline uint64_t sniff_full(int cnt)
{
    return cnt >= 64 ? ~0ULL : (1ULL << cnt) - 1;
}

// Tracks which packets of the current frame have been heard (order-free, so
// 802.11 retries and reordering are fine).
typedef struct {
    int active, ctr, cnt, done;
    uint64_t have;
} sniff_frame_t;

#define SNIFF_COMPLETED 1   // this packet completed a frame
#define SNIFF_ABANDONED 2   // a new frame started before the previous one was complete

// Snapshot collector: stores one frame's payloads in slots[SNIFF_MAX_PKTS][SNIFF_SLOT].
// Ready when the frame is complete, or (after waiting partial_after_ms without
// a complete one) when an incomplete frame is abandoned: then only its leading
// run of packets 0..k-1 is sent, which is exactly the part a JPEG decoder can
// use (the drone's JPEGs have no restart markers, so nothing after a gap decodes).
typedef struct {
    int ctr, cnt;
    uint64_t have;
    uint32_t start_ms;       // when collection (re)started, i.e. after the last send
    int send_cnt;            // packets to send (cnt, or k for a partial)
    int partial;
    uint16_t lens[SNIFF_MAX_PKTS];
} sniff_snap_t;

static inline void sniff_snap_reset(sniff_snap_t *s, uint32_t now_ms)
{
    s->ctr = -1;
    s->cnt = 0;
    s->have = 0;
    s->start_ms = now_ms;
    s->send_cnt = 0;
    s->partial = 0;
}

static inline int sniff_prefix_len(uint64_t have)
{
    int k = 0;
    while (k < 64 && (have >> k & 1))
        k++;
    return k;
}

// Returns 1 when a frame is ready to send (see send_cnt / partial).
static inline int sniff_snap_feed(sniff_snap_t *s, const sniff_vid_t *v, uint8_t *slots,
                                  uint32_t now_ms, uint32_t partial_after_ms)
{
    if (v->ctr != s->ctr || v->cnt != s->cnt) {
        if (s->ctr >= 0 && now_ms - s->start_ms >= partial_after_ms) {
            int k = sniff_prefix_len(s->have);
            if (k > 0) {             // keep the abandoned frame's good prefix; drop this packet
                s->send_cnt = k;
                s->partial = 1;
                return 1;
            }
        }
        s->ctr = v->ctr;
        s->cnt = v->cnt;
        s->have = 0;
    }
    memcpy(slots + v->idx * SNIFF_SLOT, v->payload, v->plen);
    s->lens[v->idx] = v->plen;
    s->have |= 1ULL << v->idx;
    if (s->have == sniff_full(s->cnt)) {
        s->send_cnt = s->cnt;
        s->partial = 0;
        return 1;
    }
    return 0;
}

static inline int sniff_track(sniff_frame_t *f, const sniff_vid_t *v)
{
    int flags = 0;
    if (!f->active || v->ctr != f->ctr) {
        if (f->active && !f->done)
            flags |= SNIFF_ABANDONED;
        f->active = 1;
        f->ctr = v->ctr;
        f->cnt = v->cnt;
        f->have = 0;
        f->done = 0;
    }
    if (v->cnt != f->cnt)
        return flags;
    f->have |= 1ULL << v->idx;
    if (!f->done && f->have == sniff_full(f->cnt)) {
        f->done = 1;
        flags |= SNIFF_COMPLETED;
    }
    return flags;
}

// ---- video sources -------------------------------------------------------
// A source is any transmitter (802.11 addr2) that has sent at least one valid
// '@@' video packet. It is "confirmed" once a whole frame (every packet of one
// frame counter) has been heard from it. Nothing here depends on the SSID or
// on a known MAC; those are only labels (main.cpp).

#define SNIFF_MAX_SRC 4
#define SNIFF_ANN_NEW 1        // announce flags for loop(): source first seen ...
#define SNIFF_ANN_CONFIRMED 2  // ... first complete frame

typedef struct {
    int used, confirmed, ch, announce;
    uint8_t mac[6];
    uint32_t first_ms, last_ms;  // last_ms: last frame of any kind from it
    int last_seq;
    int vid_tid;                 // TID the video uses (-1 non-QoS, -2 not yet known)
    uint32_t tsf_s;              // last beacon timestamp from this MAC, seconds (0 = none)
    sniff_frame_t trk;
    // per-second counters, cleared by sniff_src_clear_counts()
    uint32_t frames, vid, vid_bytes, fdone, fabandon, seq_new, seq_gap, seq_dup;
    int32_t rssi_sum;
    uint32_t rssi_n;
} sniff_src_t;

static inline sniff_src_t *sniff_src_find(sniff_src_t *t, const uint8_t mac[6])
{
    for (int i = 0; i < SNIFF_MAX_SRC; i++)
        if (t[i].used && memcmp(t[i].mac, mac, 6) == 0)
            return &t[i];
    return 0;
}

// Takes a free slot, else the one heard from least recently.
static inline sniff_src_t *sniff_src_add(sniff_src_t *t, const uint8_t mac[6], int ch, uint32_t now_ms)
{
    sniff_src_t *s = &t[0];
    for (int i = 0; i < SNIFF_MAX_SRC; i++) {
        if (!t[i].used) { s = &t[i]; break; }
        if ((int32_t)(t[i].last_ms - s->last_ms) < 0)
            s = &t[i];
    }
    memset(s, 0, sizeof(*s));
    s->used = 1;
    memcpy(s->mac, mac, 6);
    s->ch = ch;
    s->first_ms = s->last_ms = now_ms;
    s->last_seq = -1;
    s->vid_tid = -2;
    s->announce = SNIFF_ANN_NEW;
    return s;
}

// 802.11 sequence bookkeeping for one transmitter's video: new / missed / repeated.
// Up to 64 behind (the Block Ack window) is a retry or reordering; further behind
// means we followed a stray number (another TID's counter), so resync on this one.
static inline void sniff_src_seq(sniff_src_t *s, int seq)
{
    int d = (seq - s->last_seq) & 4095;
    if (s->last_seq < 0 || (d >= 2048 && d < 4096 - 64)) {
        s->seq_new++;
        s->last_seq = seq;
        return;
    }
    if (d == 0 || d >= 2048) {
        s->seq_dup++;
    } else {
        s->seq_new++;
        s->seq_gap += d - 1;
        s->last_seq = seq;
    }
}

// Sequence bookkeeping for one data frame from a source. Video sets the TID to follow;
// other frames count only if they are QoS frames on that same TID, because they use up
// numbers from the same counter (the drone's status and ack packets). Without them
// every such packet looked like a missed video packet. Non-QoS frames (broadcast,
// management) run on a separate counter and are left out.
static inline void sniff_src_seq_frame(sniff_src_t *s, int seq, int tid, int is_video)
{
    if (seq < 0)
        return;
    if (is_video) {
        if (tid != s->vid_tid) {
            s->vid_tid = tid;
            s->last_seq = -1;               // a different counter: start again
        }
        sniff_src_seq(s, seq);
    } else if (tid >= 0 && tid == s->vid_tid) {
        sniff_src_seq(s, seq);
    }
}

// Feeds one valid video packet. Returns sniff_track() flags.
static inline int sniff_src_video(sniff_src_t *s, const sniff_vid_t *v)
{
    s->vid++;
    s->vid_bytes += v->plen;
    int f = sniff_track(&s->trk, v);
    if (f & SNIFF_COMPLETED) {
        s->fdone++;
        if (!s->confirmed) {
            s->confirmed = 1;
            s->announce |= SNIFF_ANN_CONFIRMED;
        }
    }
    if (f & SNIFF_ABANDONED)
        s->fabandon++;
    return f;
}

static inline void sniff_src_clear_counts(sniff_src_t *s)
{
    s->frames = s->vid = s->vid_bytes = s->fdone = s->fabandon = 0;
    s->seq_new = s->seq_gap = s->seq_dup = 0;
    s->rssi_sum = 0;
    s->rssi_n = 0;
}

