// Two-frame video staging for the console firmware. Pure C, no ESP-IDF, so
// test/test_stage.c compiles it with gcc.
//
// Why: with one staging buffer, every '@@' packet that arrived while a frame was going
// out over serial (~240 ms) was dropped, and the firmware then had to wait for another
// frame, often settling for a partial one. The 2026-10-29 PCB recording showed the
// radio hearing 2.7 complete frames/s while only 1.3/s reached the host. Here one frame
// is sent while the other keeps collecting, and a complete frame is preferred over a
// partial one: partials are only produced when nothing is being sent.
//
// Memory: packets live in a shared pool of STAGE_SLOT-byte slots (allocated by the
// caller in chunks, so no single large block is needed). A frame holds a slot index
// per packet. Two average frames (~44 packets) fit; if the pool runs dry the
// collecting frame just can't complete.
//
// Roles: col = frame collecting (or -1), rdy = frame ready to send (or -1),
// snd = frame being sent (or -1). All calls are made under the caller's lock.
#pragma once
#include <stdint.h>
#include <string.h>

#define STAGE_MAX_PKTS 64
#define STAGE_SLOT 1400
#define STAGE_CHUNK_SLOTS 16          // slots per allocation (22.4 KB)
#define STAGE_MAX_CHUNKS 8
#define STAGE_NO_SLOT 0xFF

typedef struct {
    int ctr, cnt;                     // ctr -1 = empty
    uint64_t have;
    int send_cnt, partial;            // set when the frame becomes ready
    uint8_t mac[6];
    uint16_t lens[STAGE_MAX_PKTS];
    uint8_t slot[STAGE_MAX_PKTS];
} stage_frame_t;

typedef struct {
    uint8_t *chunk[STAGE_MAX_CHUNKS];
    int nslots;
    uint8_t free_list[STAGE_MAX_CHUNKS * STAGE_CHUNK_SLOTS];
    int nfree;
    stage_frame_t f[2];
    int col, rdy, snd;
    uint32_t idle_ms;                 // when the sender last became idle (partial timer)
    uint32_t pool_full;               // packets dropped because the pool was empty
} stage_t;

// chunks[i] must each hold STAGE_CHUNK_SLOTS * STAGE_SLOT bytes.
static inline void stage_init(stage_t *s, uint8_t **chunks, int nchunks, uint32_t now)
{
    memset(s, 0, sizeof(*s));
    if (nchunks > STAGE_MAX_CHUNKS) nchunks = STAGE_MAX_CHUNKS;
    for (int i = 0; i < nchunks; i++) s->chunk[i] = chunks[i];
    s->nslots = nchunks * STAGE_CHUNK_SLOTS;
    for (int i = 0; i < s->nslots; i++) s->free_list[i] = (uint8_t)(s->nslots - 1 - i);
    s->nfree = s->nslots;
    s->f[0].ctr = s->f[1].ctr = -1;
    s->col = 0;
    s->rdy = s->snd = -1;
    s->idle_ms = now;
}

static inline uint8_t *stage_ptr(const stage_t *s, int slot)
{
    return s->chunk[slot / STAGE_CHUNK_SLOTS] + (slot % STAGE_CHUNK_SLOTS) * STAGE_SLOT;
}

static inline uint64_t stage__full(int cnt)
{
    return cnt >= 64 ? ~0ULL : (1ULL << cnt) - 1;
}

static inline void stage__clear(stage_t *s, stage_frame_t *f)
{
    for (int i = 0; i < STAGE_MAX_PKTS; i++)
        if (f->have >> i & 1)
            s->free_list[s->nfree++] = f->slot[i];
    f->have = 0;
    f->ctr = -1;
    f->cnt = 0;
    f->send_cnt = 0;
    f->partial = 0;
}

static inline int stage__prefix(uint64_t have)
{
    int k = 0;
    while (k < 64 && (have >> k & 1)) k++;
    return k;
}

// The collecting frame is ready: hand it to the sender, keep collecting if a frame is free.
static inline void stage__ready(stage_t *s)
{
    s->rdy = s->col;
    s->col = s->snd < 0 ? 1 - s->rdy : -1;
    if (s->col >= 0) stage__clear(s, &s->f[s->col]);
}

// Drop everything (source switch, snapshots off). Collection restarts if on is set.
static inline void stage_reset(stage_t *s, int on, uint32_t now)
{
    stage__clear(s, &s->f[0]);
    stage__clear(s, &s->f[1]);
    s->col = on ? 0 : -1;
    s->rdy = s->snd = -1;
    s->idle_ms = now;
}

// Drop only the half-collected frame (source changed); a frame being sent finishes.
static inline void stage_drop_collecting(stage_t *s)
{
    if (s->col >= 0) stage__clear(s, &s->f[s->col]);
}

// One valid '@@' packet. Returns 1 if a frame became ready with this call.
// partial_after_ms: with nothing being sent or waiting, an incomplete frame's leading
// run 0..k-1 is released once this long has passed since the sender went idle.
static inline int stage_feed(stage_t *s, const uint8_t mac[6], int ctr, int cnt, int idx,
                             const uint8_t *payload, int plen, uint32_t now, uint32_t partial_after_ms)
{
    if (s->col < 0 || cnt < 1 || cnt > STAGE_MAX_PKTS || idx < 0 || idx >= cnt ||
        plen < 0 || plen > STAGE_SLOT)
        return 0;
    int ready = 0;
    stage_frame_t *f = &s->f[s->col];
    if (ctr != f->ctr || cnt != f->cnt) {
        // A new frame starts. Only when the sender is idle may the old one go as a partial.
        int k = f->ctr >= 0 ? stage__prefix(f->have) : 0;
        if (k > 0 && s->snd < 0 && s->rdy < 0 && now - s->idle_ms >= partial_after_ms) {
            f->send_cnt = k;
            f->partial = 1;
            stage__ready(s);                 // snd < 0, so the other frame now collects
            ready = 1;
            f = &s->f[s->col];
        } else {
            stage__clear(s, f);
        }
        f->ctr = ctr;
        f->cnt = cnt;
        memcpy(f->mac, mac, 6);
    }
    if (!(f->have >> idx & 1)) {
        if (s->nfree == 0) {
            s->pool_full++;
            return ready;
        }
        f->slot[idx] = s->free_list[--s->nfree];
        f->have |= 1ULL << idx;
    }
    memcpy(stage_ptr(s, f->slot[idx]), payload, plen);
    f->lens[idx] = (uint16_t)plen;
    if (f->have != stage__full(f->cnt))
        return ready;
    f->send_cnt = f->cnt;
    f->partial = 0;
    if (s->rdy >= 0) {
        // A frame is waiting that the sender hasn't taken yet (col exists, so snd < 0):
        // this newer complete frame replaces it.
        int old = s->rdy;
        s->rdy = s->col;
        s->col = old;
        stage__clear(s, &s->f[old]);
    } else {
        stage__ready(s);
    }
    return 1;
}

// Sender: take the ready frame, or NULL. The frame stays valid until stage_sent().
static inline stage_frame_t *stage_take(stage_t *s)
{
    if (s->snd >= 0) return &s->f[s->snd];
    if (s->rdy < 0) return 0;
    s->snd = s->rdy;
    s->rdy = -1;
    if (s->col < 0) {
        s->col = 1 - s->snd;
        stage__clear(s, &s->f[s->col]);
    }
    return &s->f[s->snd];
}

// Sender: the taken frame is out (or abandoned). Frees its slots.
static inline void stage_sent(stage_t *s, uint32_t now)
{
    if (s->snd < 0) return;
    int done = s->snd;
    stage__clear(s, &s->f[done]);
    s->snd = -1;
    if (s->col < 0 && s->rdy != done) s->col = done;
    if (s->rdy < 0) s->idle_ms = now;
}
