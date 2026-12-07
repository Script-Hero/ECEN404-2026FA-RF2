// Host test for src/txq.h: gcc -Wall -o /tmp/t test/test_txq.c && /tmp/t
// The queue holds whole small messages (stats/nRF/Wi-Fi/acks). It never stores a
// partial message and counts drops when full. loop() drains it before sending video,
// which is what gives small messages priority over video on the serial link.
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../src/txq.h"

static uint8_t arena[256];

static int push_str(txq_t *q, const char *s)
{
    return txq_push(q, (const uint8_t *)s, (int)strlen(s));
}

static void test_fifo(void)
{
    txq_t q;
    txq_init(&q, arena, sizeof(arena));
    assert(push_str(&q, "alpha"));
    assert(push_str(&q, "bravo"));

    uint8_t out[64];
    int n = txq_pop(&q, out, sizeof(out));
    assert(n == 5 && memcmp(out, "alpha", 5) == 0);
    n = txq_pop(&q, out, sizeof(out));
    assert(n == 5 && memcmp(out, "bravo", 5) == 0);
    assert(txq_pop(&q, out, sizeof(out)) == 0);   // empty
    assert(q.drops == 0);
    printf("  fifo: two messages in order, then empty\n");
}

// Filling past capacity drops whole messages and counts them; queued ones stay intact.
static void test_overflow_is_whole_message(void)
{
    uint8_t small[32];
    txq_t q;
    txq_init(&q, small, sizeof(small));
    int stored = 0;
    for (int i = 0; i < 100; i++)
        stored += txq_push(&q, (const uint8_t *)"0123456789", 10);   // 10 + 2 header = 12 each
    assert(stored > 0 && stored < 100);
    assert(q.drops == (uint32_t)(100 - stored));

    uint8_t out[64];
    int popped = 0, n;
    while ((n = txq_pop(&q, out, sizeof(out))) > 0) {
        assert(n == 10 && memcmp(out, "0123456789", 10) == 0);       // never a fragment
        popped++;
    }
    assert(popped == stored);
    printf("  overflow: stored %d, dropped %u, each intact\n", stored, q.drops);
}

// Repeated push/pop must wrap around the ring without corruption.
static void test_wraparound(void)
{
    uint8_t small[40];
    txq_t q;
    txq_init(&q, small, sizeof(small));
    uint8_t out[64];
    for (int i = 0; i < 1000; i++) {
        char msg[16];
        int len = sprintf(msg, "m%d", i);
        if (txq_push(&q, (const uint8_t *)msg, len)) {
            int n = txq_pop(&q, out, sizeof(out));
            assert(n == len && memcmp(out, msg, len) == 0);
        }
    }
    printf("  wraparound: 1000 push/pop cycles clean\n");
}

// A message larger than the arena can never be stored (and is counted as a drop).
static void test_too_big(void)
{
    uint8_t small[16];
    txq_t q;
    txq_init(&q, small, sizeof(small));
    uint8_t big[100];
    memset(big, 'x', sizeof(big));
    assert(txq_push(&q, big, sizeof(big)) == 0);
    assert(q.drops == 1);
    printf("  too_big: oversize message refused\n");
}

// peek_len reports the next message's length without consuming it (so pump() can
// check for serial room first), including when the length header wraps the ring.
static void test_peek_len(void)
{
    uint8_t small[16];
    txq_t q;
    txq_init(&q, small, sizeof(small));
    assert(txq_peek_len(&q) == 0);                 // empty
    uint8_t out[16];
    for (int i = 0; i < 50; i++) {                 // odd sizes walk the header across the wrap
        char msg[8];
        int len = 1 + i % 7;
        memset(msg, 'a' + i % 26, len);
        assert(txq_push(&q, (const uint8_t *)msg, len));
        assert(txq_peek_len(&q) == len);
        assert(txq_peek_len(&q) == len);           // peeking twice changes nothing
        assert(txq_pop(&q, out, sizeof(out)) == len && memcmp(out, msg, len) == 0);
    }
    assert(txq_peek_len(&q) == 0);
    printf("  peek_len: length without consuming, across the wrap\n");
}

int main(void)
{
    test_fifo();
    test_overflow_is_whole_message();
    test_wraparound();
    test_too_big();
    test_peek_len();
    printf("test_txq: OK\n");
    return 0;
}
