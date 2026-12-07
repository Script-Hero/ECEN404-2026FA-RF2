// Host test for src/proto.h: gcc -Wall -o /tmp/t test/test_proto.c && /tmp/t
// Checks framing against the generated golden vectors and the resync/overflow paths.
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../src/proto.h"
#include "vectors.h"

static int feed_all(proto_deframer_t *d, const uint8_t *w, int n, proto_msg_t *out, int max)
{
    int got = 0;
    proto_msg_t m;
    for (int i = 0; i < n; i++)
        if (proto_feed(d, w[i], &m) && got < max)
            out[got++] = m;
    return got;
}

// Every vector: build == wire, and deframing the wire yields (type, seq, payload).
static void test_vectors(void)
{
    uint8_t wire[PROTO_MAX_WIRE];
    for (int i = 0; i < N_FRAME_VECTORS; i++) {
        const frame_vec_t *v = &FRAME_VECTORS[i];
        int wn = proto_frame(v->type, v->seq, v->pl, v->pn, wire);
        assert(wn == v->wn);
        assert(memcmp(wire, v->wire, wn) == 0);

        proto_deframer_t d;
        proto_deframer_init(&d);
        proto_msg_t m[4];
        int got = feed_all(&d, wire, wn, m, 4);
        assert(got == 1);
        assert(m[0].type == v->type && m[0].seq == v->seq && m[0].pn == v->pn);
        assert(memcmp(m[0].pl, v->pl, v->pn) == 0);
        assert(d.crc_errors == 0 && d.cobs_errors == 0 && d.overflows == 0);
    }
    printf("  vectors: %d frames build+parse ok\n", N_FRAME_VECTORS);
}

// Garbage (e.g. ROM bootloader text) before a delimiter is dropped; the next frames parse.
static void test_resync(void)
{
    uint8_t wire[PROTO_MAX_WIRE], a[PROTO_MAX_WIRE], b[PROTO_MAX_WIRE];
    const char *junk = "ets Jun  8 2016 00:22:57\r\nrst:0x1 (POWERON)\r\n";
    int an = proto_frame(FRAME_VECTORS[0].type, 7, FRAME_VECTORS[0].pl, FRAME_VECTORS[0].pn, a);
    int bn = proto_frame(0x02, 9, (const uint8_t *)"\x00hi", 3, b);
    int n = 0;
    memcpy(wire + n, junk, strlen(junk)); n += strlen(junk);
    wire[n++] = 0x00;                       // delimiter closes the junk chunk
    memcpy(wire + n, a, an); n += an;
    memcpy(wire + n, b, bn); n += bn;

    proto_deframer_t d;
    proto_deframer_init(&d);
    proto_msg_t m[4];
    int got = feed_all(&d, wire, n, m, 4);
    assert(got == 2);
    assert(m[0].seq == 7 && m[1].seq == 9 && m[1].pn == 3);
    assert(d.crc_errors + d.cobs_errors == 1);   // the junk chunk
    printf("  resync: dropped junk, parsed %d frames after it\n", got);
}

// A body longer than the buffer is abandoned; the deframer recovers at the next delimiter.
static void test_overflow(void)
{
    uint8_t wire[PROTO_MAX_WIRE + 4096], good[PROTO_MAX_WIRE];
    int n = 0;
    for (int i = 0; i < PROTO_MAX_BODY + 2048; i++)
        wire[n++] = 0x07;                   // never zero: one huge chunk
    wire[n++] = 0x00;
    int gn = proto_frame(0x02, 42, (const uint8_t *)"\x00ok", 3, good);
    memcpy(wire + n, good, gn); n += gn;

    proto_deframer_t d;
    proto_deframer_init(&d);
    proto_msg_t m[4];
    int got = feed_all(&d, wire, n, m, 4);
    assert(got == 1 && m[0].seq == 42);
    assert(d.overflows == 1);
    printf("  overflow: recovered after a %d-byte junk chunk\n", PROTO_MAX_BODY + 2048);
}

// A single flipped payload byte fails CRC and is counted, not delivered.
static void test_bad_crc(void)
{
    uint8_t wire[PROTO_MAX_WIRE];
    int wn = proto_frame(0x02, 1, (const uint8_t *)"abc", 3, wire);
    wire[2] ^= 0xFF;                         // corrupt inside the COBS body

    proto_deframer_t d;
    proto_deframer_init(&d);
    proto_msg_t m[4];
    int got = feed_all(&d, wire, wn, m, 4);
    assert(got == 0);
    assert(d.crc_errors + d.cobs_errors == 1);
    printf("  bad_crc: corrupt frame dropped and counted\n");
}

// Garbage on the line (a floating IO33, U3 rebooting) is dropped, and the next good
// frame still decodes.
static void test_garbage_then_valid_frame(void)
{
    proto_deframer_t d;
    proto_deframer_init(&d);
    proto_msg_t m;
    int got = 0;
    for (int i = 0; i < 500; i++) got += proto_feed(&d, 0xA5, &m);
    got += proto_feed(&d, 0x00, &m);
    assert(got == 0);
    uint8_t pl[14] = {2, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 11, (uint8_t)-61, 0, 0, 1, 0, 1, 0};
    uint8_t wire[PROTO_MAX_WIRE];
    int wn = proto_frame(PROTO_SCAN, 7, pl, sizeof(pl), wire);
    for (int i = 0; i < wn; i++) got += proto_feed(&d, wire[i], &m);
    assert(got == 1);
    assert(m.type == 0x05 && m.pn == 14);
    assert(d.cobs_errors + d.crc_errors + d.overflows >= 1);
    printf("garbage then valid frame ok\n");
}

int main(void)
{
    test_vectors();
    test_resync();
    test_overflow();
    test_bad_crc();
    test_garbage_then_valid_frame();
    printf("test_proto: OK\n");
    return 0;
}
