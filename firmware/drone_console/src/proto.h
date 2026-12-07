// Serial framing for the receive-only drone console (docs/console_protocol.md).
// Pure C, no ESP-IDF, so test/test_proto.c compiles it with gcc.
//
// Wire: COBS(body) 0x00, where body = type u8 | seq u16 LE | payload | crc16 LE,
// crc = CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) over type|seq|payload.
// A bad chunk is counted and dropped; the deframer resyncs at the next 0x00.
#pragma once
#include <stdint.h>
#include <string.h>

#define PROTO_MAX_BODY 1600
// COBS adds one overhead byte per 254, plus the code byte and the delimiter.
#define PROTO_MAX_WIRE (PROTO_MAX_BODY + PROTO_MAX_BODY / 254 + 8)

// ---- message ids (mirror tools/console_proto.py) -------------------------
enum {
    PROTO_HELLO_REPLY = 0x01, PROTO_LOG = 0x02, PROTO_STATS = 0x03, PROTO_SOURCE = 0x04,
    PROTO_SCAN = 0x05,                       // U3 scanner report, relayed by U2
    PROTO_WIFI_PKT = 0x10, PROTO_VIDEO_PART = 0x11, PROTO_VIDEO_END = 0x12,
    PROTO_NRF_PKT = 0x20, PROTO_NRF_SURVEY = 0x21, PROTO_CMD_ACK = 0x31,
    PROTO_HELLO = 0x80, PROTO_SET_CHANNEL = 0x81, PROTO_SNAPS = 0x82, PROTO_CLEAR_LABELS = 0x83,
    PROTO_NRF_MODE = 0x89, PROTO_SELFTEST = 0x8A,
    PROTO_SELECT_SOURCE = 0x8C,              // pin one drone MAC (receive filter only)
    PROTO_SELECT_CONTROLLER = 0x8D,          // select an observed link (receive filter only)
    // No flight-control or radio transmit opcodes.
};
enum { PROTO_ACK_OK = 0, PROTO_ACK_REFUSED = 1, PROTO_ACK_BADARG = 2 };

static inline uint16_t proto_crc16(const uint8_t *d, int n, uint16_t crc)
{
    for (int i = 0; i < n; i++) {
        crc ^= (uint16_t)d[i] << 8;
        for (int b = 0; b < 8; b++)
            crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
    }
    return crc;
}

// COBS-encode n bytes into out (no trailing delimiter). Returns the encoded length.
// out must hold at least n + n/254 + 2 bytes.
static inline int proto_cobs_encode(const uint8_t *d, int n, uint8_t *out)
{
    int code_i = 0, len = 1, code = 1;
    out[0] = 0;                              // placeholder for the first code byte
    for (int i = 0; i < n; i++) {
        if (d[i] == 0) {
            out[code_i] = (uint8_t)code;
            code_i = len++;
            out[code_i] = 0;
            code = 1;
        } else {
            out[len++] = d[i];
            if (++code == 0xFF) {
                out[code_i] = (uint8_t)code;
                code_i = len++;
                out[code_i] = 0;
                code = 1;
            }
        }
    }
    out[code_i] = (uint8_t)code;
    return len;
}

// COBS-decode n bytes into out. Returns the decoded length, or -1 if malformed.
static inline int proto_cobs_decode(const uint8_t *d, int n, uint8_t *out)
{
    int i = 0, o = 0;
    while (i < n) {
        int code = d[i];
        if (code == 0)
            return -1;                      // a 0 can only be the delimiter, never inside
        i++;
        if (i + code - 1 > n)
            return -1;                      // block overruns the chunk
        for (int k = 0; k < code - 1; k++)
            out[o++] = d[i + k];
        i += code - 1;
        if (code < 0xFF && i < n)
            out[o++] = 0;
    }
    return o;
}

// Build a full wire frame (incl. trailing 0x00) into out. Returns its length.
// body is scratch space of at least PROTO_MAX_BODY + 8 bytes.
static inline int proto_frame_buf(uint8_t type, uint16_t seq, const uint8_t *pl, int pn, uint8_t *out,
                                  uint8_t *body)
{
    body[0] = type;
    body[1] = (uint8_t)(seq & 0xFF);
    body[2] = (uint8_t)(seq >> 8);
    if (pn > 0)
        memcpy(body + 3, pl, pn);
    uint16_t c = proto_crc16(body, 3 + pn, 0xFFFF);
    body[3 + pn] = (uint8_t)(c & 0xFF);
    body[4 + pn] = (uint8_t)(c >> 8);
    int wl = proto_cobs_encode(body, 5 + pn, out);
    out[wl] = 0;                            // delimiter
    return wl + 1;
}

static inline int proto_frame(uint8_t type, uint16_t seq, const uint8_t *pl, int pn, uint8_t *out)
{
    uint8_t body[PROTO_MAX_BODY + 8];
    return proto_frame_buf(type, seq, pl, pn, out, body);
}

typedef struct {
    uint8_t type;
    uint16_t seq;
    const uint8_t *pl;                      // valid until the next proto_feed() call
    int pn;
} proto_msg_t;

typedef struct {
    uint8_t buf[PROTO_MAX_BODY + 16];       // raw chunk, then reused to hold the payload
    int len;
    int skip;                               // dropping an over-long chunk until the next delimiter
    uint32_t crc_errors, cobs_errors, overflows;
} proto_deframer_t;

static inline void proto_deframer_init(proto_deframer_t *d)
{
    memset(d, 0, sizeof(*d));
}

// Feed one received byte. Returns 1 and fills m when a valid frame completes, else 0.
static inline int proto_feed(proto_deframer_t *d, uint8_t b, proto_msg_t *m)
{
    if (b) {
        if (d->skip)
            return 0;
        if (d->len >= (int)sizeof(d->buf)) {
            d->overflows++;
            d->skip = 1;
            d->len = 0;
            return 0;
        }
        d->buf[d->len++] = b;
        return 0;
    }
    int chunklen = d->len;
    d->len = 0;
    if (d->skip) {
        d->skip = 0;
        return 0;
    }
    if (chunklen == 0)
        return 0;
    uint8_t body[PROTO_MAX_BODY + 16];
    int bl = proto_cobs_decode(d->buf, chunklen, body);
    if (bl < 0) {
        d->cobs_errors++;
        return 0;
    }
    if (bl < 5) {
        d->crc_errors++;
        return 0;
    }
    uint16_t got = (uint16_t)(body[bl - 2] | (body[bl - 1] << 8));
    if (proto_crc16(body, bl - 2, 0xFFFF) != got) {
        d->crc_errors++;
        return 0;
    }
    m->type = body[0];
    m->seq = (uint16_t)(body[1] | (body[2] << 8));
    m->pn = bl - 5;
    memcpy(d->buf, body + 3, m->pn);        // stash payload where the caller can read it
    m->pl = d->buf;
    return 1;
}
