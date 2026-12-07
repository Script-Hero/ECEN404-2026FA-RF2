// Host test: the emulator's XN297 encoder reproduces real captured frames bit for bit
// (up to the end of their CRC) and round-trips through the console's decoder.
//   firmware/drone_emulator/test/run.sh
#include <stdio.h>
#include <stdlib.h>
#include "../src/xn297_tx.h"
#include "../../drone_console/test/vectors.h"

static int fails = 0;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL %s:%d ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static const uint8_t ADDR[4] = { 0xCC, 0xDD, 0xEE, 0xDD };

// Compare the first nbits bits of a and b.
static int same_bits(const uint8_t *a, const uint8_t *b, int nbits)
{
    for (int i = 0; i < nbits; i++) {
        int x = (a[i / 8] >> (7 - i % 8)) & 1, y = (b[i / 8] >> (7 - i % 8)) & 1;
        if (x != y)
            return 0;
    }
    return 1;
}

static void test_real_vectors(void)
{
    int checked = 0;
    for (int v = 0; v < N_XN297_VECTORS; v++) {
        const xn297_vec_t *t = &XN297_VECTORS[v];
        if (!t->ok)
            continue;
        // pid / no-ack bits straight from the capture (descrambled)
        int a = 4;
        uint8_t ua = t->raw[a] ^ xn297_scramble[a], ub = t->raw[a + 1] ^ xn297_scramble[a + 1];
        int pid = ((ua & 1) << 1) | (ub >> 7), noack = (ub >> 6) & 1;
        uint8_t raw[32];
        int n = xn297_encode(ADDR, 4, t->payload, t->plen, pid, noack, raw);
        CHECK(n == 4 + t->plen + 4, "vector %d: encode length %d", v, n);
        int nbits = (4 + t->plen + 1) * 8 + 2 + 16;     // through the end of the CRC
        CHECK(same_bits(raw, t->raw, nbits), "vector %d: encoded bits differ from the capture", v);
        checked++;
    }
    CHECK(checked >= 10, "only %d valid vectors", checked);
    printf("  real captures reproduced: %d frames\n", checked);
}

static void test_roundtrip(void)
{
    srand(1);
    for (int it = 0; it < 2000; it++) {
        uint8_t pl[32], raw[32];
        int plen = it % 3 == 0 ? 0 : 16;
        for (int k = 0; k < plen; k++)
            pl[k] = (uint8_t)rand();
        int pid = rand() & 3, noack = rand() & 1;
        CHECK(xn297_encode(ADDR, 4, pl, plen, pid, noack, raw) > 0, "encode failed");
        for (int k = 4 + plen + 4; k < 32; k++)
            raw[k] = (uint8_t)rand();                  // filler must not matter
        xn297_frame_t f;
        int ok = xn297_decode(raw, 32, &f);
        CHECK(ok, "iteration %d: decoder rejected an encoded frame", it);
        if (!ok)
            continue;
        CHECK(f.scr == 1 && f.alen == 4 && xn297_is_drone_link(&f), "iteration %d: wrong framing", it);
        CHECK(f.plen == plen && memcmp(f.payload, pl, plen) == 0, "iteration %d: payload mismatch", it);
    }
}

static void test_checksum(void)
{
    // bind packet from KNOWLEDGE §4 and a real e2 (vector payloads)
    uint8_t bind[16] = { 0x00, 0x28, 0x00, 0x00, 0x36, 0x3d, 0x41, 0x3f, 0, 0, 0x40, 0, 0xa5, 0, 0xa4, 0xad };
    drone_fix_checksum(bind, 1);
    CHECK(bind[3] == 0x08, "bind b3 %02x", bind[3]);
    for (int v = 0; v < N_XN297_VECTORS; v++) {
        const xn297_vec_t *t = &XN297_VECTORS[v];
        if (!t->ok || t->plen != 16)
            continue;
        uint8_t p[16];
        memcpy(p, t->payload, 16);
        p[13] = 0;
        drone_fix_checksum(p, p[0] == 0xE2);
        CHECK(memcmp(p, t->payload, 16) == 0, "vector %d checksum", v);
    }
}

int main(void)
{
    test_real_vectors();
    test_roundtrip();
    test_checksum();
    if (fails) {
        printf("%d failure(s)\n", fails);
        return 1;
    }
    printf("test_xn297_tx: ok\n");
    return 0;
}
