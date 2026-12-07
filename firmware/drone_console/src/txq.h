// Byte-ring queue of whole messages for the receive-only console firmware.
// Pure C, so test/test_txq.c compiles it with gcc.
//
// Producers (the Wi-Fi promiscuous callback on core 0, the nRF task on core 1)
// push small framed messages here; loop() drains all of them to the serial port
// before it sends any video. That ordering is what gives stats/nRF/Wi-Fi priority
// over bulky video, and video is dropped at the source (the snapshot path) when the
// link is behind. A push either stores the whole message or drops it and counts it;
// a partial message is never stored.
//
// Not internally locked: the caller wraps push/pop in a portMUX critical section
// (firmware) or runs single-threaded (host test).
#pragma once
#include <stdint.h>
#include <string.h>

typedef struct {
    uint8_t *buf;
    int cap;
    int head;                 // next byte to read
    int tail;                 // next byte to write
    int used;                 // bytes currently stored (incl. 2-byte length headers)
    uint32_t drops;
} txq_t;

static inline void txq_init(txq_t *q, uint8_t *storage, int cap)
{
    q->buf = storage;
    q->cap = cap;
    q->head = q->tail = q->used = 0;
    q->drops = 0;
}

static inline void txq__put(txq_t *q, const uint8_t *d, int n)
{
    int first = q->cap - q->tail;
    if (first > n)
        first = n;
    memcpy(q->buf + q->tail, d, first);
    if (n > first)
        memcpy(q->buf, d + first, n - first);
    q->tail = (q->tail + n) % q->cap;
    q->used += n;
}

// Store one message. Returns 1 if stored, 0 if it didn't fit (drop counted).
static inline int txq_push(txq_t *q, const uint8_t *data, int len)
{
    if (len < 0 || len > 0xFFFF || len + 2 > q->cap - q->used) {
        q->drops++;
        return 0;
    }
    uint8_t hdr[2] = { (uint8_t)(len & 0xFF), (uint8_t)(len >> 8) };
    txq__put(q, hdr, 2);
    txq__put(q, data, len);
    return 1;
}

static inline void txq__get(txq_t *q, uint8_t *out, int n)
{
    int first = q->cap - q->head;
    if (first > n)
        first = n;
    memcpy(out, q->buf + q->head, first);
    if (n > first)
        memcpy(out + first, q->buf, n - first);
    q->head = (q->head + n) % q->cap;
    q->used -= n;
}

// Length of the next message without consuming it, or 0 if the queue is empty.
static inline int txq_peek_len(const txq_t *q)
{
    if (q->used < 2)
        return 0;
    return q->buf[q->head] | (q->buf[(q->head + 1) % q->cap] << 8);
}

// Pop the next message into out. Returns its length, or 0 if the queue is empty.
// If out is too small the message is discarded and 0 is returned.
static inline int txq_pop(txq_t *q, uint8_t *out, int maxlen)
{
    if (q->used < 2)
        return 0;
    uint8_t hdr[2];
    txq__get(q, hdr, 2);
    int len = hdr[0] | (hdr[1] << 8);
    if (len > maxlen) {
        txq__get(q, out, len);            // consume and drop; keeps the ring aligned
        return 0;
    }
    txq__get(q, out, len);
    return len;
}
