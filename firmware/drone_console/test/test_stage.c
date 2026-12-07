// Host test for src/stage.h (two-frame video staging).
#include <stdio.h>
#include <stdlib.h>
#include <assert.h>
#include "../src/stage.h"

static uint8_t *chunks[STAGE_MAX_CHUNKS];
static stage_t st;
static const uint8_t MAC[6] = {1, 2, 3, 4, 5, 6};
static uint8_t pl[STAGE_SLOT];

static void setup(int nchunks)
{
    for (int i = 0; i < nchunks; i++)
        if (!chunks[i]) chunks[i] = malloc(STAGE_CHUNK_SLOTS * STAGE_SLOT);
    stage_init(&st, chunks, nchunks, 0);
}

static int feed(int ctr, int cnt, int idx, uint32_t now, uint32_t pa)
{
    memset(pl, (ctr * 7 + idx) & 0xFF, sizeof(pl));
    return stage_feed(&st, MAC, ctr, cnt, idx, pl, 1390, now, pa);
}

static void feed_all(int ctr, int cnt, uint32_t now)
{
    for (int i = 0; i < cnt; i++) feed(ctr, cnt, i, now, 1000000);
}

static void check_frame(const stage_frame_t *f, int ctr, int n)
{
    assert(f && f->ctr == ctr && f->send_cnt == n);
    for (int i = 0; i < n; i++) {
        assert(f->lens[i] == 1390);
        assert(stage_ptr(&st, f->slot[i])[0] == ((ctr * 7 + i) & 0xFF));
        assert(stage_ptr(&st, f->slot[i])[1389] == ((ctr * 7 + i) & 0xFF));
    }
}

int main(void)
{
    // 1. complete frame, out of order, with a duplicate
    setup(6);
    assert(st.nfree == 96);
    feed(5, 4, 2, 0, 250); feed(5, 4, 0, 0, 250); feed(5, 4, 2, 0, 250); feed(5, 4, 3, 0, 250);
    assert(stage_take(&st) == 0);
    assert(feed(5, 4, 1, 0, 250) == 1);
    stage_frame_t *f = stage_take(&st);
    check_frame(f, 5, 4);
    assert(!f->partial && st.nfree == 92);
    puts("  complete: ok");

    // 2. collection continues while that frame is being sent
    feed_all(6, 40, 10);
    assert(st.rdy >= 0 && st.col < 0);       // one sending, one waiting: nothing collects
    feed_all(7, 40, 20);                     // dropped
    assert(stage_take(&st) == f);            // still the frame being sent
    stage_sent(&st, 30);
    assert(st.col >= 0);
    f = stage_take(&st);
    check_frame(f, 6, 40);
    assert(st.nfree == 96 - 40);
    stage_sent(&st, 40);
    assert(st.nfree == 96 && stage_take(&st) == 0);
    puts("  collect during send: ok");

    // 3. no partial while a frame is being sent; partial once idle long enough
    setup(6);
    feed_all(1, 10, 0);
    f = stage_take(&st);
    assert(f);
    feed(2, 10, 0, 100, 250); feed(2, 10, 1, 100, 250);   // incomplete
    assert(feed(3, 10, 0, 500, 250) == 0);                // sender busy: frame 2 dropped
    assert(st.rdy < 0);
    stage_sent(&st, 600);
    feed(3, 10, 1, 610, 250);
    assert(feed(4, 10, 0, 700, 250) == 0);                // idle only 100 ms
    feed(4, 10, 1, 700, 250); feed(4, 10, 3, 700, 250);   // prefix 0..1
    assert(feed(5, 10, 0, 900, 250) == 1);                // idle 300 ms: frame 4 goes partial
    f = stage_take(&st);
    check_frame(f, 4, 2);
    assert(f->partial);
    stage_sent(&st, 910);
    puts("  partial rule: ok");

    // 4. a complete frame replaces a waiting partial / older complete frame
    setup(6);
    feed(1, 10, 0, 0, 0);
    assert(feed(2, 3, 0, 10, 0) == 1);       // frame 1 partial ready (partial_after 0)
    assert(st.rdy >= 0 && st.f[st.rdy].partial);
    feed(2, 3, 1, 10, 0);
    assert(feed(2, 3, 2, 10, 0) == 1);
    f = stage_take(&st);
    check_frame(f, 2, 3);
    assert(!f->partial);
    stage_sent(&st, 20);
    assert(st.nfree == 96);
    puts("  complete beats partial: ok");

    // 5. pool exhaustion: frame can't complete, nothing leaks
    setup(1);                                // 16 slots
    feed_all(1, 12, 0);
    f = stage_take(&st);
    feed_all(2, 12, 10);                     // only 4 slots left
    assert(st.pool_full == 8 && st.rdy < 0);
    stage_sent(&st, 20);
    feed_all(3, 12, 30);
    f = stage_take(&st);
    check_frame(f, 3, 12);
    stage_sent(&st, 40);
    assert(st.nfree == 16);
    puts("  pool exhaustion: ok");

    // 6. reset / drop
    setup(6);
    feed(1, 10, 0, 0, 250);
    stage_drop_collecting(&st);
    assert(st.nfree == 96);
    feed_all(2, 5, 0);
    stage_take(&st);
    feed(3, 10, 0, 0, 250);
    stage_reset(&st, 0, 5);
    assert(st.nfree == 96 && st.col < 0 && stage_take(&st) == 0);
    assert(feed(4, 2, 0, 6, 250) == 0);
    stage_reset(&st, 1, 6);
    feed_all(4, 2, 7);
    check_frame(stage_take(&st), 4, 2);
    puts("  reset: ok");

    // 7. random soak: slots never leak or double-free
    setup(6);
    srand(1);
    uint32_t now = 0;
    for (int it = 0; it < 200000; it++) {
        now += rand() % 3;
        int ctr = (it / 60) & 0xFF, cnt = 30 + ((it / 60) % 25);
        if (rand() % 100 < 96)
            stage_feed(&st, MAC, ctr, cnt, rand() % cnt, pl, 1390, now, 120);
        if (rand() % 40 == 0) stage_take(&st);
        if (rand() % 90 == 0) stage_sent(&st, now);
        int used = 0;
        for (int k = 0; k < 2; k++)
            for (int i = 0; i < 64; i++) used += st.f[k].have >> i & 1;
        assert(used + st.nfree == 96);
        assert(st.col != st.rdy || st.col < 0);
        assert(st.col != st.snd || st.col < 0);
        assert(st.rdy != st.snd || st.rdy < 0);
    }
    puts("  soak: ok");
    puts("test_stage: OK");
    return 0;
}
