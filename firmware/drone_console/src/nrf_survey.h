// Single nRF receiver. All transitions run in its task; no SPI, RTOS or heap here.
#pragma once
#include "proto.h"
#include "xn297.h"

enum {
    NS_SURVEY = 0, NS_LOCK = 1, NS_LEGACY = 2,
    NS_CHANNELS = 126, NS_CAP = 8, NS_CANDS = 8, NS_NONE = 255, NS_DWELL_MS = 20,
    NS_PROBE_MS = 300, NS_STEP_MS = 45, NS_EDGE_MS = 15000, NS_EVIDENCE_MS = 5000,
    NS_REPLACE_MS = 60000, NS_REPORT_MS = 250, NS_LOCK_PRIOR_MS = 50, NS_LOCK_WINDOW_MS = 10000,
    NS_MAX_REPORT = 4 + NS_CAP * 16,
};

typedef struct {
    uint8_t key[8];                 // addr (MSB first) + smallest-first directed cycle
    uint8_t shared;                 // bit i: another confirmed cycle used edge i
    uint8_t tag[2];                 // remote ID (b14-15) of the link that confirmed it
    uint8_t ambiguous;              // a second remote ID confirmed the same key
    uint32_t seen, samples;
} ns_row_t;

// Survey evidence for one link, keyed by address + tag = payload b14-15. The tag is the
// remote's: remote #1 sends a4ad bound to either drone, and the drone echoes it in its
// a0 replies (2026-11-23). It is internal only: rows stay keyed by address + cycle.
// Every remote packet is a whole edge (heard-on channel -> announced next hop), so
// missed packets only delay the cycle. Drone a0 replies are NOT evidence: they also
// carry the tag, but a drone answering another remote's bind on ch 40 replies with its
// own remote's tag there (2026-11-23), which put ch 40 into remote #1's cycle.
// Evidence that can't be one 4-cycle (two next hops from one channel, a fifth channel)
// means the tag isn't unique after all: the candidate is cleared and, for a while,
// confirmed only from four heard edges.
typedef struct {
    uint8_t addr[4], tag[2], n, cn, conflicted;
    uint8_t from[4], to[4], chans[4];
    uint32_t at[4], chan_at[4], used, conflict_at;
} ns_cand_t;

typedef struct {
    ns_row_t rows[NS_CAP];
    ns_cand_t cands[NS_CANDS];
    uint8_t count, ncands, mode, selected, ch, sweep;
    uint32_t tuned, started, evidence;
    uint8_t has_evidence, dirty;
    uint8_t following, follow;      // chasing candidate `follow` to finish its cycle
    uint8_t lock_edges;             // consecutive selected edges since selection/reacquisition
    uint16_t lock_hits[4];          // selected remote's packets heard per cycle channel
    uint32_t lock_ms[4], lock_t;    // time listened on each cycle channel, last accounting
} ns_state_t;

static inline void ns_init(ns_state_t *s, uint32_t now)
{
    memset(s, 0, sizeof(*s));
    s->selected = NS_NONE;
    s->ch = s->sweep = 52;          // start in the WF22's labeled band, sweep ALL RF_CH values
    s->tuned = now;
    s->dirty = 1;
}

static inline int ns_shape(const uint8_t *key)
{
    for (int i = 4; i < 8; ++i) {
        if (key[i] >= NS_CHANNELS || key[i] < key[4]) return 0;
        for (int j = 4; j < i; ++j) if (key[j] == key[i]) return 0;
    }
    return 1;
}

// Caller has already verified the XN297 CRC. Don't use the address of the lab
// unit as a family ID: the 16-byte layout and its inner checksum identify the protocol.
static inline int ns_next(const xn297_frame_t *f, uint8_t rx)
{
    int hop = xn297_next_hop(f);
    if (!f->scr || f->alen != 4 || hop < 0 || hop >= NS_CHANNELS || hop == rx) return -1;
    unsigned sum = (unsigned)hop;
    for (int i = 4; i <= 12; ++i) sum += f->payload[i];
    return f->payload[13] == (uint8_t)sum && f->payload[3] == (sum >> 8) * 4 ? hop : -1;
}

static inline int ns_edge(const uint8_t *key, const uint8_t *addr, uint8_t ch, uint8_t next)
{
    if (memcmp(key, addr, 4)) return -1;
    for (int i = 0; i < 4; ++i)
        if (key[4+i] == ch && key[4+((i+1)&3)] == next) return i;
    return -1;
}

static inline void ns_sweep_next(ns_state_t *s, uint32_t now)
{
    s->following = 0;
    s->ch = s->sweep = (s->sweep + 1) % NS_CHANNELS;
    s->tuned = now;
}

// May be called without receiving anything. Neither raw noise nor packets from
// already-known links can hold the sweep on one channel.
static inline void ns_tick(ns_state_t *s, uint32_t now)
{
    if (s->has_evidence && now - s->evidence >= NS_EVIDENCE_MS) s->has_evidence = 0;
    if (s->mode == NS_SURVEY) {
        if (s->following ? now - s->started >= NS_PROBE_MS || now - s->tuned >= NS_STEP_MS
                         : now - s->tuned >= NS_DWELL_MS) ns_sweep_next(s, now);
    } else if (s->mode == NS_LOCK) {
        const uint8_t *cycle = s->rows[s->selected].key + 4;
        int cur = 0;
        while (cur < 4 && cycle[cur] != s->ch) ++cur;
        if (cur < 4) {
            s->lock_ms[cur] += now - s->lock_t;
            if (s->lock_ms[cur] > NS_LOCK_WINDOW_MS)    // forget slowly: reception changes
                for (int i = 0; i < 4; ++i) { s->lock_hits[i] /= 2; s->lock_ms[i] /= 2; }
        }
        s->lock_t = now;
        if (now - s->tuned < NS_DWELL_MS) return;
        // Missed: wait where the selected remote has been heard at the best rate per
        // millisecond listened (remote #1: 65 ~25/s, 54 never). Ranking by raw hits
        // parks the receiver wherever it got lucky first, since it only hears where it
        // listens. The +1 / +NS_LOCK_PRIOR_MS prior makes untried channels look good.
        s->lock_edges = 0;
        int best = 0;
        for (int i = 1; i < 4; ++i)
            if ((uint64_t)(s->lock_hits[i] + 1) * (s->lock_ms[best] + NS_LOCK_PRIOR_MS) >
                (uint64_t)(s->lock_hits[best] + 1) * (s->lock_ms[i] + NS_LOCK_PRIOR_MS)) best = i;
        s->ch = cycle[best];
        s->tuned = now;
    }
}

static inline void ns_sample(ns_row_t *r, uint32_t now, uint32_t n)
{
    r->seen = now;
    r->samples = UINT32_MAX - r->samples < n ? UINT32_MAX : r->samples + n;
}

// Insert (or refresh) the row for addr + cycle `path` (four distinct channels in hop order),
// confirmed by the remote with ID `tag`.
static inline void ns_confirm(ns_state_t *s, const uint8_t *addr, const uint8_t *path,
                              const uint8_t *tag, uint32_t now)
{
    uint8_t key[8];
    memcpy(key, addr, 4);
    int min = 0;
    for (int i = 1; i < 4; ++i) if (path[i] < path[min]) min = i;
    for (int i = 0; i < 4; ++i) key[4+i] = path[(min+i)&3];
    int oldest = 0;
    for (int i = 0; i < s->count; ++i) {
        if (!memcmp(key, s->rows[i].key, 8)) {
            // Two remotes with identical keys: the ID can't stand for the row any more.
            if (memcmp(s->rows[i].tag, tag, 2)) s->rows[i].ambiguous = 1;
            ns_sample(&s->rows[i], now, 1);
            return;
        }
        if (now - s->rows[i].seen > now - s->rows[oldest].seen) oldest = i;
    }
    // Remember collisions even if the other row is eventually replaced, or all
    // slots are busy. A shared edge can never positively attribute a stick sample.
    uint8_t shared = 0;
    for (int i = 0; i < s->count; ++i) {
        for (int e = 0; e < 4; ++e) {
            int hit = ns_edge(s->rows[i].key, key, key[4+e], key[4+((e+1)&3)]);
            if (hit >= 0) {
                s->rows[i].shared |= 1u << hit;
                shared |= 1u << e;
            }
        }
    }
    int slot;
    if (s->count < NS_CAP) slot = s->count++;
    else if (now - s->rows[oldest].seen >= NS_REPLACE_MS) slot = oldest;
    else return;
    ns_row_t *r = &s->rows[slot];
    memcpy(r->key, key, 8);
    memcpy(r->tag, tag, 2);
    r->ambiguous = 0;
    r->shared = shared;
    r->samples = 0;
    ns_sample(r, now, 1);
    s->dirty = 1;
}

// The candidate's cycle, if its edges allow exactly one. A WF22 hop list always has
// four slots (the bind packet's b4-7), so edges spanning four channels fix the order:
// three chained ones, or two disjoint ones (a->b, c->d forces b->c, d->a). That matters
// for remote #1, whose packets on 54 and 61 are rarely heard (54->61: 20 of ~960 edges
// on 09-29). While the tag is suspect, only four heard edges count.
static inline int ns_cycle(const ns_cand_t *c, uint8_t *path, uint32_t now)
{
    int strict = c->conflicted && now - c->conflict_at < NS_EDGE_MS;
    if (c->cn != 4 || c->n < 2 || (strict && c->n != 4)) return 0;
    static const uint8_t perms[6][3] = {{1,2,3},{1,3,2},{2,1,3},{2,3,1},{3,1,2},{3,2,1}};
    int found = 0;
    for (int p = 0; p < 6; ++p) {
        uint8_t o[4] = { c->chans[0], c->chans[perms[p][0]], c->chans[perms[p][1]], c->chans[perms[p][2]] };
        int ok = 1;
        for (int e = 0; ok && e < c->n; ++e) {
            int k = 0;
            while (k < 4 && o[k] != c->from[e]) ++k;
            ok = k < 4 && o[(k+1)&3] == c->to[e];
        }
        if (ok && found++) return 0;            // two orders fit: not determined yet
        if (ok) memcpy(path, o, 4);
    }
    return found;
}

static inline int ns_cand(ns_state_t *s, const xn297_frame_t *f, uint32_t now)
{
    int ci = 0, lru = 0;
    while (ci < s->ncands && (memcmp(s->cands[ci].addr, f->addr, 4) || memcmp(s->cands[ci].tag, f->payload + 14, 2))) {
        if (now - s->cands[ci].used > now - s->cands[lru].used) lru = ci;
        ++ci;
    }
    ns_cand_t *c = &s->cands[ci];
    if (ci == s->ncands) {
        ci = s->ncands < NS_CANDS ? s->ncands++ : lru;
        c = &s->cands[ci];
        memset(c, 0, sizeof(*c));
        memcpy(c->addr, f->addr, 4);
        memcpy(c->tag, f->payload + 14, 2);
    }
    c->used = now;
    int k = 0;                       // drop stale evidence: hop lists may change on rebind
    for (int i = 0; i < c->n; ++i) if (now - c->at[i] < NS_EDGE_MS) {
        c->from[k] = c->from[i]; c->to[k] = c->to[i]; c->at[k] = c->at[i]; ++k;
    }
    c->n = k;
    k = 0;
    for (int i = 0; i < c->cn; ++i) if (now - c->chan_at[i] < NS_EDGE_MS) {
        c->chans[k] = c->chans[i]; c->chan_at[k] = c->chan_at[i]; ++k;
    }
    c->cn = k;
    return ci;
}

static inline void ns_clear(ns_cand_t *c, uint32_t now)
{
    c->n = c->cn = 0;
    c->conflicted = 1;
    c->conflict_at = now;
}

// Add a channel (an end of a heard edge) to the link's set; 0 if it would be a fifth.
static inline int ns_member(ns_cand_t *c, uint8_t ch, uint32_t now)
{
    int i = 0;
    while (i < c->cn && c->chans[i] != ch) ++i;
    if (i == 4) return 0;
    if (i == c->cn) c->chans[c->cn++] = ch;
    c->chan_at[i] = now;
    return 1;
}

static inline int ns_add_edge(ns_cand_t *c, uint8_t rx, uint8_t next, uint32_t now)
{
    int i = 0;
    while (i < c->n && c->from[i] != rx) ++i;
    if (i < c->n ? c->to[i] != next : c->n == 4) return 0;
    if (i == c->n) { c->from[i] = rx; c->to[i] = next; ++c->n; }
    c->at[i] = now;
    return ns_member(c, rx, now) && ns_member(c, next, now);
}

// Record one remote packet's edge. Returns the candidate index; *cyclic is set when
// its cycle is now determined (its row was refreshed).
static inline int ns_learn(ns_state_t *s, const xn297_frame_t *f, uint8_t rx, uint8_t next,
                           uint32_t now, int *cyclic)
{
    int ci = ns_cand(s, f, now);
    ns_cand_t *c = &s->cands[ci];
    if (!ns_add_edge(c, rx, next, now)) {
        ns_clear(c, now);
        ns_add_edge(c, rx, next, now);
    }
    uint8_t path[4];
    *cyclic = ns_cycle(c, path, now);
    if (*cyclic) ns_confirm(s, c->addr, path, c->tag, now);
    return ci;
}

static inline int ns_heard(ns_state_t *s, const xn297_frame_t *f, uint8_t rx, uint32_t now)
{
    int next = ns_next(f, rx);
    if (next >= 0) { s->evidence = now; s->has_evidence = 1; }
    return next;
}

// Returns true ONLY for an individually attributable locked packet. rx is the physical
// channel of the read, not the pending tune: the edge rx -> next is true whichever
// channel the receiver meant to be on.
static inline int ns_observe(ns_state_t *s, const xn297_frame_t *f, uint8_t rx, uint32_t now)
{
    int next = ns_heard(s, f, rx, now);
    if (next < 0 || s->mode == NS_LEGACY) return 0;
    if (s->mode == NS_LOCK) {
        ns_row_t *r = &s->rows[s->selected];
        int edge = ns_edge(r->key, f->addr, rx, next);
        if (edge < 0) return 0;
        if (!r->ambiguous) {
            // The remote ID names the selected remote in every packet, so each one on
            // the selected cycle counts at once, shared edge or not. Waiting for four
            // consecutive edges never happened for remote #1, which is barely heard on
            // 54 and 61 (2026-11-23). Only its own packets steer the receiver; rx is the
            // physical channel, so a FIFO sibling from the previous channel still counts.
            if (memcmp(f->payload + 14, r->tag, 2)) return 0;
            if (s->lock_hits[edge] < UINT16_MAX) ++s->lock_hits[edge];
            if (rx == s->ch) { s->ch = next; s->tuned = now; }
            ns_sample(r, now, 1);
            return 1;
        }
        // Without a usable ID: four consecutive matching edges, never on a shared edge.
        if (rx != s->ch) return 0;
        s->ch = next;
        s->tuned = now;
        if (s->lock_edges < 4) ++s->lock_edges;
        if (s->lock_edges < 4 || (r->shared & (1u << edge))) return 0;
        ns_sample(r, now, 1);
        return 1;
    }
    int cyclic;
    int ci = ns_learn(s, f, rx, (uint8_t)next, now, &cyclic);
    if (cyclic) {
        // Known link: don't chase it, so the sweep keeps finding the others.
        if (s->following && s->follow == ci) { s->following = 0; s->tuned = now; }
    } else if (rx == s->ch && (!s->following || s->follow == ci)) {
        if (!s->following) { s->following = 1; s->follow = (uint8_t)ci; s->started = now; }
        s->ch = (uint8_t)next;
        s->tuned = now;
    }
    return 0;
}

// Syntactically invalid selections are BADARG; well-formed but unknown keys
// are REFUSED. An empty selection also returns from legacy OFF/FIXED/FOLLOW.
static inline int ns_select(ns_state_t *s, const uint8_t *key, int len, uint32_t now)
{
    if (len && (len != 8 || !ns_shape(key))) return PROTO_ACK_BADARG;
    if (len) {
        int i = 0;
        while (i < s->count && memcmp(key, s->rows[i].key, 8)) ++i;
        if (i == s->count) return PROTO_ACK_REFUSED;
        s->selected = i;
        s->mode = NS_LOCK;
        s->ch = key[4];
    } else {
        s->selected = NS_NONE;
        s->mode = NS_SURVEY;
        ns_sweep_next(s, now);
    }
    s->following = 0;
    s->lock_edges = 0;
    memset(s->lock_hits, 0, sizeof(s->lock_hits));
    memset(s->lock_ms, 0, sizeof(s->lock_ms));
    s->lock_t = now;
    s->tuned = now;
    s->dirty = 1;
    return PROTO_ACK_OK;
}

static inline int ns_report(const ns_state_t *s, uint32_t now, uint8_t *out)
{
    out[0] = s->mode;
    out[1] = s->has_evidence && now - s->evidence < NS_EVIDENCE_MS;
    out[2] = s->selected;
    out[3] = s->count;
    for (int i = 0; i < s->count; ++i) {
        uint8_t *p = out + 4 + 16*i;
        const ns_row_t *r = &s->rows[i];
        memcpy(p, r->key, 8);
        uint32_t age = now - r->seen;
        for (int j = 0; j < 4; ++j) {
            p[8+j] = (uint8_t)(age >> (8*j));
            p[12+j] = (uint8_t)(r->samples >> (8*j));
        }
    }
    return 4 + 16*s->count;
}
