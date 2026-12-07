// Host test for src/xn297.h: gcc -Wall -o /tmp/t test/test_xn297.c && /tmp/t
// Decodes real captured nRF frames and checks the payload byte-for-byte against
// tools/nrf_decode.py (via the generated XN297_VECTORS). Also checks that noise
// frames are rejected and that the e2 next-hop byte is read correctly.
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../src/nrf_survey.h"
#include "vectors.h"

static void test_decode_matches_python(void)
{
    int ok = 0, rejected = 0;
    for (int i = 0; i < N_XN297_VECTORS; i++) {
        const xn297_vec_t *v = &XN297_VECTORS[i];
        xn297_frame_t f;
        int got = xn297_decode(v->raw, 32, &f);
        assert(got == v->ok);
        if (v->ok) {
            assert(f.plen == v->plen);
            assert(memcmp(f.payload, v->payload, v->plen) == 0);
            ok++;
        } else {
            rejected++;
        }
    }
    printf("  decode: %d frames match python, %d noise frames rejected\n", ok, rejected);
    assert(ok > 0);
}

// A decoded remote (e2) payload names the next hop channel in byte 1.
static void test_next_hop(void)
{
    int e2 = 0;
    for (int i = 0; i < N_XN297_VECTORS; i++) {
        const xn297_vec_t *v = &XN297_VECTORS[i];
        if (!v->ok || v->plen != 16 || v->payload[0] != 0xE2)
            continue;
        xn297_frame_t f;
        assert(xn297_decode(v->raw, 32, &f));
        int hop = xn297_next_hop(&f);
        assert(hop == v->payload[1]);
        assert(hop == 54 || hop == 61 || hop == 63 || hop == 65);
        assert(ns_next(&f, hop == 54 ? 63 : hop == 61 ? 54 : hop == 65 ? 61 : 65) == hop);
        e2++;
    }
    printf("  next_hop: read the hop channel from %d e2 frames\n", e2);
    assert(e2 > 0);
}

// A drone (a0) or bind (00) frame is not a remote packet, so it has no next hop.
static void test_non_remote_no_hop(void)
{
    for (int i = 0; i < N_XN297_VECTORS; i++) {
        const xn297_vec_t *v = &XN297_VECTORS[i];
        if (!v->ok || v->plen != 16 || (v->payload[0] != 0x00 && v->payload[0] != 0xA0))
            continue;
        xn297_frame_t f;
        assert(xn297_decode(v->raw, 32, &f));
        assert(xn297_next_hop(&f) == -1);
    }
    printf("  non_remote: a0/bind frames report no hop\n");
}

// Remote #2 (2026-11-23, captures/nrf_rx_20261123_035457_bound_both_pairs and
// _035008_bind_remote2_2cycles): its stick packets are type 0d, not e2. Same layout
// and checksum; its drone's a0 and its bind 00 still carry no hop.
static void test_remote2_type_0d(void)
{
    static const char *hexes[3] = {
        "3E5F9626A490FA4589AECCC85229EE1F4762885C9C94A59405EAF7AA6ABD3752", // 0d, ch 57 -> 62
        "3E5F9626A5BD9B660DAE8C801257C23C4762971C9CAE03D40000D95CB4B2224A", // a0 (drone #2)
        "3E5F9626A53CE06605B5AB971AE9EE1F474BC81C9CAB2F140D60765BEDEF5DBD", // 00 bind, ch 40
    };
    const int want[3] = { 62, -1, -1 };
    for (int i = 0; i < 3; i++) {
        uint8_t raw[32];
        for (int k = 0; k < 32; k++) sscanf(hexes[i] + 2*k, "%2hhx", &raw[k]);
        xn297_frame_t f;
        assert(xn297_decode(raw, 32, &f) && f.plen == 16);
        assert(xn297_next_hop(&f) == want[i]);
        assert(ns_next(&f, 57) == want[i]);
    }
    printf("  remote2: 0d stick frame hops 57->62; its a0 and bind don't\n");
}

int main(void)
{
    test_decode_matches_python();
    test_next_hop();
    test_non_remote_no_hop();
    test_remote2_type_0d();
    printf("test_xn297: OK\n");
    return 0;
}
