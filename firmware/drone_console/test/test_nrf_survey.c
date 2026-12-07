// Native receiver state machine tests. Inputs to ns_observe are CRC-decoded frames,
// not radio transmissions. None of the discovery scenarios uses a bind packet.
#include <assert.h>
#include <stdio.h>
#include "../src/nrf_survey.h"
#include "beeping_capture.h"

// The two real WF22 remotes (2026-11-23): same default address, own hop list + tag.
static const uint8_t r1[] = {0xcc, 0xdd, 0xee, 0xdd, 54, 61, 65, 63};
static const uint8_t r2[] = {0xcc, 0xdd, 0xee, 0xdd, 54, 57, 62, 68};
static const uint8_t t1[] = {0xe2, 0xa4, 0xad}, t2[] = {0x0d, 0x64, 0xfa};
// Synthetic: b shares edge 52->61 with a; c has a's hops at another address.
static const uint8_t a[] = {0xcc, 0xdd, 0xee, 0xdd, 52, 61, 65, 63};
static const uint8_t b[] = {0xcc, 0xdd, 0xee, 0xdd, 52, 61, 97, 96};
static const uint8_t c[] = {1, 2, 3, 4, 52, 61, 65, 63};
static const uint8_t ta[] = {0xe2, 1, 1}, tb[] = {0xe2, 2, 2}, tc[] = {0xe2, 3, 3};

static xn297_frame_t frame(const uint8_t *key, const uint8_t *tag, int edge)
{
    xn297_frame_t f = {0};
    f.scr = 1; f.alen = 4; f.plen = 16;
    memcpy(f.addr, key, 4);
    f.payload[0] = tag[0];
    f.payload[1] = key[4+((edge+1)&3)];
    f.payload[4] = f.payload[5] = f.payload[6] = f.payload[7] = 128;
    f.payload[10] = 64;
    unsigned sum = f.payload[1] + 4*128 + 64;
    f.payload[13] = (uint8_t)sum;
    f.payload[3] = (sum >> 8) * 4;
    f.payload[14] = tag[1]; f.payload[15] = tag[2];
    return f;
}

// The drone's reply on the channel of edge `edge`: no next hop, the remote's tag echoed.
static xn297_frame_t reply(const uint8_t *key, const uint8_t *tag)
{
    xn297_frame_t f = {0};
    f.scr = 1; f.alen = 4; f.plen = 16;
    memcpy(f.addr, key, 4);
    static const uint8_t pl[14] = {0xa0, 0x1f, 0, 0, 0, 0, 0x04, 0, 0x1f, 0x0d, 0x71, 0, 0, 0xc0};
    memcpy(f.payload, pl, 14);
    f.payload[14] = tag[1]; f.payload[15] = tag[2];
    return f;
}

static void reply_on(ns_state_t *s, const uint8_t *key, const uint8_t *tag, uint8_t ch, uint32_t now)
{
    xn297_frame_t f = reply(key, tag);
    ns_observe(s, &f, ch, now);
}

// One transmission on edge `edge`; heard only if the single receiver is tuned there.
static int hear(ns_state_t *s, const uint8_t *key, const uint8_t *tag, int edge, uint32_t now)
{
    uint8_t rx = key[4 + (edge&3)];
    if (s->ch != rx) return 0;
    xn297_frame_t f = frame(key, tag, edge);
    return ns_observe(s, &f, rx, now);
}

// Hand the survey all four edges directly, as if tuned to each in turn.
static void teach(ns_state_t *s, const uint8_t *key, const uint8_t *tag, uint32_t now)
{
    for (int e = 0; e < 4; ++e) {
        xn297_frame_t f = frame(key, tag, e);
        ns_observe(s, &f, key[4+e], now);
    }
    s->following = 0;
}

static int row_of(const ns_state_t *s, const uint8_t *key)
{
    for (int i = 0; i < s->count; ++i) if (!memcmp(s->rows[i].key, key, 8)) return i;
    return -1;
}

static uint32_t rng = 1;
static int lucky(unsigned pct) { rng = rng * 1103515245u + 12345u; return (rng >> 16) % 100 < pct; }

// deaf: a channel this sender is never heard on (0 = none); is_reply: the drone's a0.
typedef struct { const uint8_t *key, *tag; unsigned catch_pct, phase, deaf, is_reply; } tx_t;

// Remotes hop every 4 ms (a 16 ms cycle, real: ~3.6/14 ms), each heard only with
// probability catch_pct when the receiver is on its channel. Returns the time at
// which all `want` remotes have rows, or 0 if `ms` ran out.
static uint32_t run(ns_state_t *s, const tx_t *tx, int ntx, int want, uint32_t now, uint32_t ms,
                    uint8_t *visited)
{
    for (uint32_t end = now + ms; now < end; ++now) {
        ns_tick(s, now);
        if (visited && !s->following) visited[s->ch] = 1;
        for (int i = 0; i < ntx; ++i)
            if (now % 4 == tx[i].phase && lucky(tx[i].catch_pct) &&
                tx[i].key[4 + (now/4 & 3)] != tx[i].deaf) {
                if (!tx[i].is_reply) hear(s, tx[i].key, tx[i].tag, (int)(now / 4), now);
                else if (s->ch == tx[i].key[4 + (now/4 & 3)]) reply_on(s, tx[i].key, tx[i].tag, s->ch, now);
            }
        int got = 0;
        for (int i = 0; i < ntx; ++i) got += row_of(s, tx[i].key) >= 0;
        if (want && got >= want) return now;
    }
    return 0;
}

static void test_validation(void)
{
    xn297_frame_t f = frame(a, ta, 0);
    f.payload[13] ^= 1; assert(ns_next(&f, 52) < 0);
    f = frame(a, ta, 0); f.payload[3] += 4; assert(ns_next(&f, 52) < 0);
    f = frame(a, ta, 0); f.scr = 0; assert(ns_next(&f, 52) < 0);
    f = frame(a, ta, 0); f.alen = 5; assert(ns_next(&f, 52) < 0);
    f = frame(a, ta, 0); f.plen--; assert(ns_next(&f, 52) < 0);
    f = frame(a, ta, 0); f.payload[0] = 0xa0; assert(ns_next(&f, 52) < 0);
    f.payload[0] = 0; assert(ns_next(&f, 52) < 0);
    f = frame(a, ta, 0); f.payload[1] = 126; f.payload[13] = (uint8_t)(126 + 576); assert(ns_next(&f, 52) < 0);
    f = frame(a, ta, 0); assert(ns_next(&f, 61) < 0);
    assert(ns_next(&f, 52) == 61);
    f = frame(r2, t2, 1); assert(ns_next(&f, 57) == 62);     // remote #2's type 0d
    puts("  validation: checksum, address width, type 00/a0, hop range");
}

// Remote #1 was caught ~15 % of the time on the breadboard: still found, no resets.
static void test_lossy_single(void)
{
    ns_state_t s; ns_init(&s, 0);
    tx_t tx[] = {{r1, t1, 15, 0, 0, 0}};
    uint32_t t = run(&s, tx, 1, 1, 0, 60000, NULL);
    assert(t && s.count == 1 && !memcmp(s.rows[0].key, r1, 8));
    printf("  lossy_single: remote #1 at 15%% catch found after %.1f s\n", t / 1000.0);
}

// Both real remotes at once, same address, sharing channel 54 but no edge.
static void test_real_pair(void)
{
    ns_state_t s; ns_init(&s, 0);
    uint8_t visited[NS_CHANNELS] = {0};
    // As on air with old batteries: remote #1 is never heard on 54 and is weak
    // elsewhere, while its drone's replies come through on all four channels.
    tx_t tx[] = {{r1, t1, 10, 0, 54, 0}, {r1, t1, 25, 1, 0, 1}, {r2, t2, 35, 2, 0, 0}};
    // (the replies must not matter: they are ignored)
    uint32_t t = run(&s, tx, 3, 2, 0, 60000, visited);
    assert(t && s.count == 2 && !s.rows[0].shared && !s.rows[1].shared);
    run(&s, tx, 3, 0, t, 5000, visited);                     // known links don't stall the sweep
    for (int i = 0; i < NS_CHANNELS; ++i) assert(visited[i]);
    assert(s.count == 2);
    printf("  real_pair: both remotes found after %.1f s, sweep still covers 0-125\n", t / 1000.0);
}

// If two remotes ever shared a tag, their edges conflict: no row may be a mix.
static void test_tag_collision_fails_safe(void)
{
    ns_state_t s; ns_init(&s, 0);
    tx_t tx[] = {{r1, t1, 40, 0, 0, 0}, {r2, t1, 40, 2, 0, 0}};
    run(&s, tx, 2, 0, 0, 60000, NULL);
    for (int i = 0; i < s.count; ++i)
        assert(!memcmp(s.rows[i].key, r1, 8) || !memcmp(s.rows[i].key, r2, 8));
    printf("  tag_collision: %d row(s), none a mix of the two cycles\n", s.count);
}

// A remote packet makes the receiver chase the next hop, within a budget.
static void test_follow_and_deadlines(void)
{
    ns_state_t s; ns_init(&s, UINT32_MAX - 40);          // across millis() rollover
    uint32_t now = UINT32_MAX - 40;
    s.ch = 54;
    assert(!hear(&s, r1, t1, 0, now));
    assert(s.following && s.ch == 61);
    ns_tick(&s, now + NS_STEP_MS - 1); assert(s.following && s.ch == 61);
    ns_tick(&s, now + NS_STEP_MS); assert(!s.following && s.ch == 53);
    // Edges arriving just inside the step timeout still stop at the overall budget.
    s.ch = 54; now += 100;
    hear(&s, r1, t1, 0, now);
    assert(s.following);
    s.tuned = now + NS_PROBE_MS - 1;                         // as if an edge just arrived
    ns_tick(&s, now + NS_PROBE_MS - 1); assert(s.following);
    ns_tick(&s, now + NS_PROBE_MS); assert(!s.following);
    // Continuous CRC-valid non-remote traffic does not stall a dwell.
    uint8_t ch = s.ch;
    xn297_frame_t f = frame(a, ta, 0); f.payload[0] = 0xa0;
    now += NS_PROBE_MS;
    for (int i = 0; i <= NS_DWELL_MS; ++i) { ns_tick(&s, now + i); ns_observe(&s, &f, s.ch, now + i); }
    assert(s.ch == (uint8_t)(ch + 1) && !s.following && !s.count);
    // A known link doesn't capture the receiver either.
    teach(&s, r1, t1, now);
    assert(s.count == 1);
    s.ch = 54; s.tuned = now;
    hear(&s, r1, t1, 0, now + 1);
    assert(!s.following && s.ch == 54 && s.rows[0].samples == 3);
    puts("  follow: chase within step/probe budgets, a0 and known links don't hold the dwell");
}

static void test_stale_and_conflicting_edges(void)
{
    ns_state_t s; ns_init(&s, 0);
    for (int e = 0; e < 2; ++e) { xn297_frame_t f = frame(r1, t1, e); ns_observe(&s, &f, r1[4+e], 0); }
    xn297_frame_t f = frame(r1, t1, 2);
    ns_observe(&s, &f, r1[6], NS_EDGE_MS);                  // first two are stale by now
    assert(!s.count);
    ns_init(&s, 0);
    for (int e = 0; e < 2; ++e) { f = frame(r1, t1, e); ns_observe(&s, &f, r1[4+e], 1); }
    f = frame(r2, t1, 0); ns_observe(&s, &f, 54, 2);         // 54->57 contradicts 54->61
    f = frame(r1, t1, 2); ns_observe(&s, &f, 65, 3);
    assert(!s.count);
    assert(s.ncands == 1 && s.cands[0].n == 2);
    // Three chained edges fix the fourth; a closed 3-cycle or a fork does not.
    ns_init(&s, 0);
    for (int e = 1; e < 4; ++e) { f = frame(r1, t1, e); ns_observe(&s, &f, r1[4+e], 1); }
    assert(s.count == 1 && !memcmp(s.rows[0].key, r1, 8));
    static const uint8_t tri[] = {0xcc, 0xdd, 0xee, 0xdd, 10, 20, 30, 10};
    ns_init(&s, 0);
    for (int e = 0; e < 3; ++e) { f = frame(tri, t1, e); ns_observe(&s, &f, tri[4+e], 1); }
    assert(!s.count);
    // Two disjoint edges span all four channels and fix the order; one edge doesn't.
    ns_init(&s, 0);
    f = frame(r1, t1, 1); ns_observe(&s, &f, 61, 1);          // 61->65
    assert(!s.count);
    f = frame(r1, t1, 3); ns_observe(&s, &f, 63, 2);          // 63->54
    assert(s.count == 1 && !memcmp(s.rows[0].key, r1, 8));
    // Drone replies are not evidence and never retune.
    ns_init(&s, 0);
    for (int e = 0; e < 4; ++e) reply_on(&s, r1, t1, r1[4+e], 1);
    assert(!s.ncands && s.ch == 52 && !s.following);
    puts("  edges: stale edges expire, contradictions clear, edges over 4 channels fix the cycle, replies ignored");
}

// Replay the real capture in which the survey reported the bogus row [40, 61, 65, 63].
static void test_beeping_capture(void)
{
    ns_state_t s; ns_init(&s, 0);
    for (unsigned i = 0; i < N_BEEPING; ++i) {
        uint8_t raw[32];
        for (int k = 0; k < 32; k++) sscanf(BEEPING[i].raw + 2*k, "%2hhx", &raw[k]);
        xn297_frame_t f;
        if (!xn297_decode(raw, 32, &f)) continue;
        uint32_t now = BEEPING[i].t_us / 1000;
        s.ch = BEEPING[i].ch;                                 // replay as tuned at the time
        ns_observe(&s, &f, BEEPING[i].ch, now);
    }
    assert(s.count == 1 && !memcmp(s.rows[0].key, r1, 8));
    puts("  beeping capture: only remote #1's real cycle, never ch 40");
}

static void test_identity_and_lock(void)
{
    ns_state_t s; ns_init(&s, 0);
    uint32_t now = 10;
    teach(&s, a, ta, now);
    assert(s.count == 1 && !memcmp(s.rows[0].key, a, 8) && s.rows[0].samples == 2);
    assert(ns_select(&s, b, 8, now) == PROTO_ACK_REFUSED);
    assert(ns_select(&s, a, 7, now) == PROTO_ACK_BADARG);
    uint8_t malformed[8]; memcpy(malformed, a, 8);
    malformed[4] = a[7]; assert(ns_select(&s, malformed, 8, now) == PROTO_ACK_BADARG);
    malformed[4] = 64; assert(ns_select(&s, malformed, 8, now) == PROTO_ACK_BADARG);
    malformed[4] = 126; assert(ns_select(&s, malformed, 8, now) == PROTO_ACK_BADARG);
    assert(s.mode == NS_SURVEY);
    teach(&s, b, tb, now); teach(&s, c, tc, now);
    assert(s.count == 3 && s.rows[0].shared == 1 && s.rows[1].shared == 1 && !s.rows[2].shared);
    assert(ns_select(&s, a, 8, now) == PROTO_ACK_OK);
    assert(ns_select(&s, a, 8, now) == PROTO_ACK_OK);
    // Every packet of the selected remote counts at once, no warm-up. A foreign
    // packet on the shared edge 52->61 neither counts nor steers the receiver.
    for (int i = 0; i < 4; ++i) { now += 4; assert(hear(&s, a, ta, i, now)); }
    assert(s.ch == 52);
    uint32_t seen = s.rows[0].seen, samples = s.rows[0].samples;
    now += 4; assert(!hear(&s, b, tb, 0, now));
    assert(s.ch == 52 && seen == s.rows[0].seen && samples == s.rows[0].samples);
    // A FIFO sibling read after retuning still has its true channel: it counts,
    // but doesn't pull the receiver back.
    now += 4; assert(hear(&s, a, ta, 3, now) == 0);           // not tuned to 63: unheard
    xn297_frame_t sib = frame(a, ta, 3);
    assert(ns_observe(&s, &sib, 63, now) && s.ch == 52);
    seen = s.rows[0].seen; samples = s.rows[0].samples;
    for (uint32_t end = now+1800; now < end; ++now) {
        ns_tick(&s, now);
        if (now%4 == 0) assert(!hear(&s, b, tb, now/4, now));
        if (now%4 == 1) assert(!hear(&s, c, tc, now/4, now));
    }
    uint8_t p[NS_MAX_REPORT];
    assert(ns_report(&s, now, p) == 52);
    assert(p[0] == NS_LOCK && p[1] == 1 && p[2] == 0 && p[3] == 3);
    unsigned age = p[12] | (p[13] << 8);
    assert(age == now - seen && age >= 1000 && !p[14] && !p[15]);
    assert(!memcmp(p+4, a, 8) && p[16] == samples && s.rows[1].samples == 2);
    int attributed = 0;
    for (uint32_t end = now+128; now < end; ++now) {
        ns_tick(&s, now);
        if (now%4 == 0) attributed += hear(&s, a, ta, now/4, now);
    }
    assert(attributed && s.selected == 0 && now - s.rows[0].seen < 12);
    assert(ns_select(&s, NULL, 0, now) == PROTO_ACK_OK && s.mode == NS_SURVEY && s.selected == NS_NONE);
    puts("  lock: select, shared-edge guard, loss age, unlock");
}

// The lock as the breadboard hears it, catch % per cycle channel: ~1/3 of remote #2's
// packets; remote #1 with old batteries parked on one channel (2026-11-23, of ~70/s):
// 54 0, 61 ~3, 65 ~22, 63 ~12. The app shows LOST after 1 s without a counted packet.
static uint32_t lock_gap(const uint8_t *key, const uint8_t *tag, const unsigned *pct,
                         const uint8_t *other, const uint8_t *otag)
{
    ns_state_t s; ns_init(&s, 0);
    teach(&s, key, tag, 0);
    if (other) teach(&s, other, otag, 0);
    assert(ns_select(&s, key, 8, 0) == PROTO_ACK_OK);
    uint32_t last = 0, gap = 0, samples = s.rows[0].samples;
    for (uint32_t now = 1; now < 30000; ++now) {
        ns_tick(&s, now);
        if (now % 4 == 0 && lucky(pct[now/4 & 3]) && hear(&s, key, tag, (int)(now/4), now)) {
            if (now - last > gap) gap = now - last;
            last = now;
        }
        if (other && now % 4 == 2) assert(!hear(&s, other, otag, (int)(now/4), now));
    }
    if (30000 - last > gap) gap = 30000 - last;
    assert(s.rows[row_of(&s, key)].samples > samples);
    return gap;
}

static void test_lock_reception(void)
{
    static const unsigned p2[4] = {35, 35, 35, 35}, p1[4] = {0, 3, 22, 12}, p1half[4] = {0, 1, 11, 6};
    uint32_t g2 = lock_gap(r2, t2, p2, r1, t1);
    uint32_t g1 = lock_gap(r1, t1, p1, r2, t2);
    uint32_t g1w = lock_gap(r1, t1, p1half, r2, t2);
    printf("  lock_reception: longest gap in 30 s: remote #2 %u ms, remote #1 %u ms (%u ms at half its rate)\n",
           g2, g1, g1w);
    assert(g2 < 1000 && g1 < 1000);
}

// Two remotes with the same address AND cycle but different IDs: the row can't be
// pinned to one ID, so the lock falls back to four consecutive edges.
static void test_ambiguous_row(void)
{
    static const uint8_t other[] = {0xe2, 0x11, 0x22};
    ns_state_t s; ns_init(&s, 0);
    teach(&s, r1, t1, 1); teach(&s, r1, other, 2);
    assert(s.count == 1 && s.rows[0].ambiguous);
    assert(ns_select(&s, r1, 8, 3) == PROTO_ACK_OK);
    uint32_t now = 3;
    s.ch = 54;
    for (int i = 0; i < 4; ++i) { now += 4; assert(hear(&s, r1, t1, i, now) == (i == 3)); }
    puts("  ambiguous: same key from two IDs -> four-edge rule");
}

static void test_table_bound(void)
{
    ns_state_t s; ns_init(&s, 0);
    uint8_t key[8]; memcpy(key, a, 8);
    uint32_t now = 0;
    for (int i = 0; i <= NS_CAP; ++i) { key[0] = i; teach(&s, key, ta, ++now); }
    assert(s.count == NS_CAP && ns_select(&s, key, 8, now) == PROTO_ACK_REFUSED);
    now += NS_REPLACE_MS;
    teach(&s, key, ta, now);
    assert(s.count == NS_CAP && ns_select(&s, key, 8, now) == PROTO_ACK_OK);
    uint8_t report[NS_MAX_REPORT]; assert(ns_report(&s, now, report) == NS_MAX_REPORT);
    puts("  table: 8 rows, a new link replaces one idle for 60 s");
}

int main(void)
{
    test_validation(); test_lossy_single(); test_real_pair(); test_tag_collision_fails_safe();
    test_follow_and_deadlines(); test_stale_and_conflicting_edges(); test_beeping_capture();
    test_identity_and_lock(); test_lock_reception(); test_ambiguous_row();
    test_table_bound();
    puts("test_nrf_survey: OK");
    return 0;
}
