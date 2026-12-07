// U2's selected drone (pinned MAC) for the console PCB. Pure C, no ESP-IDF, so
// test/test_select.c compiles it with gcc. Callers hold the Wi-Fi mux.
//
// Rules (docs/design/specs/2026-11-05-dual-esp32-scan-lock-design.md):
// - Nothing selected: the first confirmed '@@' source, or the first drone U3
//   reports, becomes the selection. After that only SELECT_SOURCE changes it.
// - Only the selected MAC's video and Wi-Fi packets are kept.
// - No video from it for SEL_LOST_MS: lost. U2 never switches to another drone; it
//   retunes only when U3 reports the same MAC on another channel while it's lost.
#pragma once
#include <stdint.h>
#include <string.h>

#define SEL_LOST_MS 5000

typedef struct {
    int has, lost;
    uint8_t mac[6];
    int ch;                       // channel it was last heard on (or was selected on)
    uint32_t last_ms;             // last video packet from it (or when it was selected)
    int alt_ch, alt_n;            // U3 reports naming another channel while live, in a row
} sel_t;

static inline void sel_init(sel_t *s)
{
    memset(s, 0, sizeof(*s));
}

static inline int sel_is(const sel_t *s, const uint8_t *m)
{
    return s->has && m && memcmp(s->mac, m, 6) == 0;
}

// All-zero mac clears the selection.
static inline void sel_set(sel_t *s, const uint8_t mac[6], int ch, uint32_t now)
{
    static const uint8_t zero[6] = {0};
    if (memcmp(mac, zero, 6) == 0) {
        sel_init(s);
        return;
    }
    s->has = 1;
    s->lost = 0;
    memcpy(s->mac, mac, 6);
    s->ch = ch;
    s->last_ms = now;
}

// One '@@' video packet from ta. Returns 1 if it belongs to the selection (with nothing
// selected, every source does). auto_pin: pin the first confirmed source; only with a
// scanner present, so a single chip behaves as before (no pin until SELECT_SOURCE).
static inline int sel_video(sel_t *s, const uint8_t ta[6], int confirmed, int auto_pin, int cur_ch, uint32_t now)
{
    if (!s->has) {
        if (!auto_pin) return 1;
        if (!confirmed) return 0;
        sel_set(s, ta, cur_ch, now);
        return 1;
    }
    if (!sel_is(s, ta)) return 0;
    s->last_ms = now;
    s->ch = cur_ch;
    s->lost = 0;
    return 1;
}

// Forward an overheard Wi-Fi packet? Yes when nothing is selected, or when any of its
// addresses is the selected MAC (drone->phone, phone->drone, broadcast from the drone).
static inline int sel_wifi_ok(const sel_t *s, const uint8_t *a1, const uint8_t *a2, const uint8_t *a3)
{
    if (!s->has) return 1;
    return sel_is(s, a1) || sel_is(s, a2) || sel_is(s, a3);
}

// Returns 1 on the transition to lost.
static inline int sel_tick(sel_t *s, uint32_t now)
{
    if (!s->has || s->lost || now - s->last_ms <= SEL_LOST_MS) return 0;
    s->lost = 1;
    return 1;
}

// A U3 scan report of mac on ch. Returns the channel U2 should tune to, or 0.
static inline int sel_scan(sel_t *s, const uint8_t mac[6], int ch, int cur_ch, int manual, uint32_t now)
{
    if (manual || ch < 1 || ch > 13) return 0;
    if (!s->has) {
        sel_set(s, mac, ch, now);
        return ch;
    }
    if (!sel_is(s, mac)) return 0;
    if (ch == cur_ch) {
        s->alt_n = 0;
        return 0;
    }
    if (s->lost) {
        s->ch = ch;
        s->alt_n = 0;
        return ch;
    }
    // Live but U3 says it's elsewhere: U2 may be hearing it by adjacent-channel leakage.
    // Trust U3's best-RSSI channel once two reports in a row agree.
    if (ch == s->alt_ch) s->alt_n++;
    else { s->alt_ch = ch; s->alt_n = 1; }
    if (s->alt_n < 2) return 0;
    s->alt_n = 0;
    s->ch = ch;
    return ch;
}
