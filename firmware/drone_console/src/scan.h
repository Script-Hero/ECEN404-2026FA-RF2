// Drone table for the U3 scanner (pcb_scan role). Pure C, no ESP-IDF, so
// test/test_scan.c compiles it with gcc.
//
// U3 hops channels 1..13 and calls scan_video() for every '@@' video packet it hears.
// A drone on ch N is also heard weakly on neighbouring channels, so the channel an
// entry reports is the one with the best RSSI in the last full hop cycle
// (scan_cycle_end() commits it), not the last channel it was heard on.
#pragma once
#include <stdint.h>
#include <string.h>

#define SCAN_MAX 8
#define SCAN_EXPIRE_MS 8000
// A drone that is switched on but not streaming is known only from its beacons (one a
// second, and U3 is on its channel 120 ms in every 1.56 s), so those entries live longer.
#define SCAN_IDLE_EXPIRE_MS 45000
#define SCAN_F_NEW 0x01
#define SCAN_F_IDLE 0x02          // beacons only: no '@@' video heard from it

typedef struct {
    int used, is_new;
    int ready;                    // a hop cycle has committed ch: only then is it reported
    uint8_t mac[6];
    int ch, rssi;                 // committed: best channel/RSSI of the last cycle it was heard in
    uint32_t last_ms;
    uint16_t vid;                 // video packets since the last scan_pack()
    int cyc_ch, cyc_rssi;         // best so far in the current cycle (cyc_ch 0 = not heard)
    int has_video;                // '@@' video heard (else the entry comes from beacons alone)
    int beacon_ch;                // channel named in its beacon (DS Parameter Set), 0 = unknown
    uint32_t tsf_s;               // beacon timestamp, seconds since its AP started (0 = unknown)
    char ssid[33];
} scan_ent_t;

static inline void scan_init(scan_ent_t *t)
{
    memset(t, 0, sizeof(scan_ent_t) * SCAN_MAX);
}

static inline scan_ent_t *scan_find(scan_ent_t *t, const uint8_t mac[6])
{
    for (int i = 0; i < SCAN_MAX; i++)
        if (t[i].used && memcmp(t[i].mac, mac, 6) == 0)
            return &t[i];
    return 0;
}

static inline scan_ent_t *scan__new(scan_ent_t *t, const uint8_t mac[6])
{
    scan_ent_t *e = &t[0];
    for (int i = 0; i < SCAN_MAX; i++) {
        if (!t[i].used) { e = &t[i]; break; }
        // Evict a beacon-only entry before a streaming one, else the least recent.
        if (t[i].has_video < e->has_video ||
            (t[i].has_video == e->has_video && (int32_t)(t[i].last_ms - e->last_ms) < 0))
            e = &t[i];
    }
    memset(e, 0, sizeof(*e));
    e->used = 1;
    e->is_new = 1;
    memcpy(e->mac, mac, 6);
    return e;
}

// Add or update an entry for one video packet. A full table evicts the entry heard
// from least recently.
static inline scan_ent_t *scan_video(scan_ent_t *t, const uint8_t mac[6], int ch, int rssi, uint32_t now)
{
    scan_ent_t *e = scan_find(t, mac);
    if (!e) {
        e = scan__new(t, mac);
        e->ch = ch;                  // provisional; reported once a cycle has picked the best
        e->rssi = rssi;
    }
    if (!e->has_video) {
        e->has_video = 1;
        e->is_new = 1;               // an idle drone started streaming: report at once
    }
    e->last_ms = now;
    if (e->vid < 0xFFFF) e->vid++;
    if (e->cyc_ch == 0 || rssi > e->cyc_rssi) {
        e->cyc_ch = ch;
        e->cyc_rssi = rssi;
    }
    return e;
}

// A beacon whose BSSID is mac. An existing entry gets its SSID, true channel and
// timestamp. With add set (the SSID carries the drone prefix) a missing entry is
// created as idle: a drone that is on but not streaming, which video alone can't show.
// bch is the channel the beacon itself names (0 if absent): unlike the channel a
// packet was heard on, it is exact, so the entry is reportable straight away.
static inline scan_ent_t *scan_beacon(scan_ent_t *t, const uint8_t bssid[6], const char *ssid, int n,
                                      int bch, uint32_t tsf_s, int rssi, uint32_t now, int add)
{
    scan_ent_t *e = scan_find(t, bssid);
    if (!e) {
        if (!add) return 0;
        e = scan__new(t, bssid);
        e->rssi = rssi;
        e->last_ms = now;
    }
    if (n > 32) n = 32;
    if (n < 0) n = 0;
    memcpy(e->ssid, ssid, n);
    e->ssid[n] = 0;
    e->tsf_s = tsf_s;
    if (bch >= 1 && bch <= 13) {
        e->beacon_ch = bch;
        e->ch = bch;
        e->ready = 1;
    }
    if (!e->has_video) {
        e->last_ms = now;
        e->rssi = rssi;
    }
    return e;
}

// SSID element of a beacon frame (no FCS needed). Returns 1 and sets ssid/n, else 0.
static inline int scan_beacon_ssid(const uint8_t *f, int len, const char **ssid, int *n)
{
    const int o = 24 + 12;                   // MAC header + timestamp/interval/capability
    if (len < o + 2 || f[0] != 0x80) return 0;
    if (f[o] != 0 || o + 2 + f[o + 1] > len || f[o + 1] > 32) return 0;
    *ssid = (const char *)(f + o + 2);
    *n = f[o + 1];
    return 1;
}

static inline void scan_cycle_end(scan_ent_t *t)
{
    for (int i = 0; i < SCAN_MAX; i++) {
        if (!t[i].used || t[i].cyc_ch == 0) continue;
        // The beacon's own channel wins over the best-RSSI guess when we have it.
        t[i].ch = t[i].beacon_ch ? t[i].beacon_ch : t[i].cyc_ch;
        t[i].ready = 1;
        t[i].rssi = t[i].cyc_rssi;
        t[i].cyc_ch = 0;
    }
}

static inline void scan_expire(scan_ent_t *t, uint32_t now)
{
    for (int i = 0; i < SCAN_MAX; i++)
        if (t[i].used && now - t[i].last_ms > (t[i].has_video ? SCAN_EXPIRE_MS : SCAN_IDLE_EXPIRE_MS))
            t[i].used = 0;
}

// Build the SCAN payload (docs/console_protocol.md) into out (>= 50 bytes). Clears
// is_new and the video count. Returns the payload length.
static inline int scan_pack(scan_ent_t *e, uint32_t now, uint8_t *out)
{
    uint32_t idle = now - e->last_ms;
    uint16_t idle16 = idle > 0xFFFF ? 0xFFFF : (uint16_t)idle;
    int n = (int)strlen(e->ssid);
    memcpy(out, e->mac, 6);
    out[6] = (uint8_t)e->ch;
    out[7] = (uint8_t)(int8_t)e->rssi;
    memcpy(out + 8, &idle16, 2);
    memcpy(out + 10, &e->vid, 2);
    out[12] = (uint8_t)((e->is_new ? SCAN_F_NEW : 0) | (e->has_video ? 0 : SCAN_F_IDLE));
    out[13] = (uint8_t)n;
    memcpy(out + 14, e->ssid, n);
    memcpy(out + 14 + n, &e->tsf_s, 4);  // after the SSID: older parsers stop at ssidLen
    e->is_new = 0;
    e->vid = 0;
    return 18 + n;
}
