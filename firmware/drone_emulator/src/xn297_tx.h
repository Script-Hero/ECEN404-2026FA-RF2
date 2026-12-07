// XN297 enhanced/scrambled frame builder for the bench emulator: the exact inverse
// of firmware/drone_console/src/xn297.h's xn297_decode(), so an nRF24 transmitting
// the result (address = the XN297 preamble 71 0F 55 as a 3-byte address, CRC off,
// 1 Mbps, 32-byte payload) is received by the console exactly like the real remote.
// test/test_xn297_tx.c checks it against real captured frames.
//
// Bit layout after the preamble (KNOWLEDGE §4): address (LSByte first), 7-bit length
// field + 2-bit pid + 1-bit no-ack, payload bytes bit-reversed, CRC-16 (init 0xB5D2)
// over the scrambled bits, XORed with the enhanced-mode table. Scrambled throughout.
#pragma once
#include <stdint.h>
#include <string.h>
#include "../../drone_console/src/xn297.h"

// Builds the 32 raw bytes. addr is MSByte first (CC DD EE DD). Returns the number of
// meaningful bytes (the rest is filler), or 0 if the frame doesn't fit.
static inline int xn297_encode(const uint8_t *addr, int alen, const uint8_t *payload, int plen,
                               int pid, int noack, uint8_t raw[32])
{
    int n = alen + plen;                          // the decoder's boundary index
    if (alen < 3 || alen > 5 || plen < 0 || plen > 32 || n + 4 > 32 || n - 3 >= XN297_ENH_TABLE_LEN)
        return 0;
    uint8_t un[40];
    memset(un, 0, sizeof(un));
    for (int k = 0; k < alen; k++)
        un[k] = addr[alen - 1 - k];
    un[alen] = (uint8_t)((plen << 1) | ((pid >> 1) & 1));
    un[alen + 1] = (uint8_t)(((pid & 1) << 7) | ((noack & 1) << 6));
    // payload bits start 2 bits into un[alen + 1]
    for (int j = 0; j < plen; j++) {
        uint8_t b = xn297__bitrev(payload[j]);
        un[alen + 1 + j] |= (uint8_t)(b >> 2);
        un[alen + 2 + j] |= (uint8_t)(b << 6);
    }
    for (int k = 0; k < 32; k++)
        raw[k] = (uint8_t)(un[k] ^ (k < (int)sizeof(xn297_scramble) ? xn297_scramble[k] : 0));
    uint16_t crc = 0xB5D2;
    for (int i = 0; i <= n; i++)
        crc = xn297__crc_update(crc, raw[i], 8);
    crc = xn297__crc_update(crc, raw[n + 1] & 0xC0, 2);
    uint16_t got = (uint16_t)(crc ^ xn297_xor_scr_enh[n - 3]);
    raw[n + 1] = (uint8_t)((raw[n + 1] & 0xC0) | (got >> 10));
    raw[n + 2] = (uint8_t)(got >> 2);
    raw[n + 3] = (uint8_t)((raw[n + 3] & 0x3F) | ((got & 3) << 6));
    return n + 4;
}

// The 16-byte payload checksum used by both e2 and a0 (KNOWLEDGE §4):
// sum = b1 + b4..b12; b13 = sum & 0xFF; e2 also puts 4 * (sum >> 8) in b3.
static inline void drone_fix_checksum(uint8_t p[16], int set_hi)
{
    unsigned sum = p[1];
    for (int k = 4; k <= 12; k++)
        sum += p[k];
    p[13] = (uint8_t)(sum & 0xFF);
    if (set_hi)
        p[3] = (uint8_t)(4 * (sum >> 8));
}
