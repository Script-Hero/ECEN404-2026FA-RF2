// On-chip XN297 enhanced/scrambled decode for the drone's remote link.
// Pure-C port of the enhanced branch of tools/nrf_decode.py:xn297() (aw=4), so
// the firmware can descramble a received frame, confirm it is the drone link, and
// read the remote's next-hop channel to follow the frequency hopping. Receive only:
// nothing here transmits. test/test_xn297.c checks it against real captured frames.
//
// Tables copied from tools/nrf_decode.py (themselves from DIY-Multiprotocol's
// XN297_EMU). CRC-16/CCITT over addr + 9-bit PCF + payload, init 0xB5D2.
#pragma once
#include <stdint.h>
#include <string.h>

static const uint8_t xn297_scramble[] = {
    0xE3, 0xB1, 0x4B, 0xEA, 0x85, 0xBC, 0xE5, 0x66, 0x0D, 0xAE, 0x8C, 0x88, 0x12, 0x69, 0xEE, 0x1F,
    0xC7, 0x62, 0x97, 0xD5, 0x0B, 0x79, 0xCA, 0xCC, 0x1B, 0x5D, 0x19, 0x10, 0x24, 0xD3, 0xDC, 0x3F,
    0x8E, 0xC5, 0x2F, 0xAA, 0x16, 0xF3, 0x95 };
static const uint16_t xn297_xor_scr_enh[] = {
    0x0000, 0x7EBF, 0x3ECE, 0x07A4, 0xCA52, 0x343B, 0x53F8, 0x8CD0, 0x9EAC, 0xD0C0, 0x150D, 0x5186,
    0xD251, 0xA46F, 0x8435, 0xFA2E, 0x7EBD, 0x3C7D, 0x94E0, 0x3D5F, 0xA685, 0x4E47, 0xF045, 0xB483,
    0x7A1F, 0xDEA2, 0x9642, 0xBF4B, 0x032F, 0x01D2, 0xDC86, 0x92A5, 0x183A, 0xB760, 0xA953 };
static const uint16_t xn297_xor_unscr_enh[] = {
    0x0000, 0x8BE6, 0xD8EC, 0xB87A, 0x42DC, 0xAA89, 0x83AF, 0x10E4, 0xE83E, 0x5C29, 0xAC76, 0x1C69,
    0xA4B2, 0x5961, 0xB4D3, 0x2A50, 0xCB27, 0x5128, 0x7CDB, 0x7A14, 0xD5D2, 0x57D7, 0xE31D, 0xCE42,
    0x648D, 0xBF2D, 0x653B, 0x190C, 0x9117, 0x9A97, 0xABFC, 0xE68E, 0x0DE7, 0x28A2, 0x1965 };
#define XN297_ENH_TABLE_LEN 35

typedef struct {
    int scr;                  // 1 if the frame was scrambled (the drone link always is)
    int alen;                 // address length in bytes
    uint8_t addr[5];          // address, MSByte first (as XN297 firmware writes it)
    int plen;                 // payload length in bytes
    uint8_t payload[32];      // payload, bit-reversed back to how the MCU wrote it
} xn297_frame_t;

static inline uint16_t xn297__crc_update(uint16_t crc, uint8_t byte, int bits)
{
    crc ^= (uint16_t)byte << 8;
    for (int b = 0; b < bits; b++)
        crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
    return crc;
}

static inline uint8_t xn297__bitrev(uint8_t b)
{
    b = (uint8_t)(((b & 0xF0) >> 4) | ((b & 0x0F) << 4));
    b = (uint8_t)(((b & 0xCC) >> 2) | ((b & 0x33) << 2));
    b = (uint8_t)(((b & 0xAA) >> 1) | ((b & 0x55) << 1));
    return b;
}

// Decode one raw capture (the bytes after the XN297 preamble, CRC off, aw=3 sniff).
// Returns 1 and fills out on a valid enhanced frame, else 0. aw fixed at 4, matching
// tools/nrf_decode.py's Decoder(4) used to generate the vectors.
static inline int xn297_decode(const uint8_t *raw, int len, xn297_frame_t *out)
{
    const int aw = 4;
    uint16_t crc = 0xB5D2;
    for (int i = 0; i < len - 3; i++) {
        crc = xn297__crc_update(crc, raw[i], 8);
        uint16_t c2 = xn297__crc_update(crc, raw[i + 1] & 0xC0, 2);
        uint16_t got = (uint16_t)(((raw[i + 1] << 10) | (raw[i + 2] << 2) | (raw[i + 3] >> 6)) & 0xFFFF);
        if (i < 3 || i - 3 >= XN297_ENH_TABLE_LEN)
            continue;
        for (int s = 0; s < 2; s++) {
            int scr = s == 0 ? 1 : 0;
            const uint16_t *table = scr ? xn297_xor_scr_enh : xn297_xor_unscr_enh;
            if ((uint16_t)(c2 ^ table[i - 3]) != got)
                continue;
            int n = i;
            uint8_t un[40];
            int unlen = n + 2 < len ? n + 2 : len;
            for (int k = 0; k < unlen; k++)
                un[k] = (uint8_t)(raw[k] ^ (scr ? xn297_scramble[k] : 0));
            int a = aw;
            const int cand[4] = { aw, 3, 4, 5 };
            for (int ci = 0; ci < 4; ci++) {
                int l = cand[ci];
                if (l + 1 < unlen && (un[l] >> 1) == n - l) { a = l; break; }
            }
            if (a > 5 || n < a)
                return 0;                   // n == a is a valid empty ACK (plen 0)
            out->scr = scr;
            out->alen = a;
            for (int k = 0; k < a && k < 5; k++)
                out->addr[k] = un[a - 1 - k];       // MSByte first
            out->plen = n - a;
            if (out->plen > 32)
                return 0;
            for (int k = a; k < n; k++)
                out->payload[k - a] = xn297__bitrev((uint8_t)(((un[k + 1] << 2) | (un[k + 2] >> 6)) & 0xFF));
            return 1;
        }
    }
    return 0;
}

// The drone link's fixed default address (KNOWLEDGE §4), MSByte first.
static inline int xn297_is_drone_link(const xn297_frame_t *f)
{
    static const uint8_t want[4] = { 0xCC, 0xDD, 0xEE, 0xDD };
    return f->alen == 4 && memcmp(f->addr, want, 4) == 0;
}

// A remote's stick packet carries the next hop channel in payload byte 1. Its type
// byte differs per remote (e2 on remote #1, 0d on remote #2, 2026-11-23), so only
// the two known non-remote types are excluded: bind 00 and drone a0. Returns the
// hop, or -1 for a frame that shouldn't steer hopping. Callers check the checksum.
static inline int xn297_is_remote(const xn297_frame_t *f)
{
    return f->plen == 16 && f->payload[0] != 0x00 && f->payload[0] != 0xA0;
}

static inline int xn297_next_hop(const xn297_frame_t *f)
{
    return xn297_is_remote(f) ? f->payload[1] : -1;
}
