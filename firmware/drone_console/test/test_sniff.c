// Host test for src/sniff.h:  gcc -Wall -o /tmp/t test/test_sniff.c && /tmp/t
#include <assert.h>
#include <stdio.h>
#include "../src/sniff.h"

static const uint8_t DRONE[6] = {0x78, 0x53, 0xd9, 0x7a, 0xd1, 0x29};
static const uint8_t LAPTOP[6] = {0xa4, 0xf9, 0x33, 0xb8, 0x07, 0x40};

// QoS data frame drone -> laptop carrying UDP to dport. Returns length incl. 4-byte FCS.
static int data_frame(uint8_t *b, int retry, int seq, int dport, const uint8_t *pl, int plen)
{
    int n = 0;
    b[n++] = 0x88;                       // type 2, subtype 8 (QoS data)
    b[n++] = 0x02 | (retry ? 0x08 : 0);  // FromDS
    b[n++] = 0; b[n++] = 0;              // duration
    memcpy(b + n, LAPTOP, 6); n += 6;    // addr1 DA
    memcpy(b + n, DRONE, 6); n += 6;     // addr2 BSSID
    memcpy(b + n, DRONE, 6); n += 6;     // addr3 SA
    b[n++] = (seq << 4) & 0xff; b[n++] = seq >> 4;
    b[n++] = 0; b[n++] = 0;              // QoS control
    const uint8_t llc[8] = {0xaa, 0xaa, 0x03, 0, 0, 0, 0x08, 0x00};
    memcpy(b + n, llc, 8); n += 8;
    int ip = n, tot = 20 + 8 + plen;
    memset(b + n, 0, 20);
    b[ip] = 0x45; b[ip + 2] = tot >> 8; b[ip + 3] = tot & 0xff; b[ip + 8] = 64; b[ip + 9] = 17;
    n += 20;
    b[n++] = 0xf7; b[n++] = 0x32;        // sport
    b[n++] = dport >> 8; b[n++] = dport & 0xff;
    b[n++] = (plen + 8) >> 8; b[n++] = (plen + 8) & 0xff;
    b[n++] = 0; b[n++] = 0;
    memcpy(b + n, pl, plen); n += plen;
    memset(b + n, 0xee, 4); n += 4;      // FCS
    return n;
}

static int video(uint8_t *u, int ctr, int cnt, int idx, int plen)
{
    int total = plen + 10;
    u[0] = '@'; u[1] = '@'; u[2] = ctr; u[3] = 0; u[4] = cnt; u[5] = idx;
    u[6] = total & 0xff; u[7] = total >> 8;
    for (int i = 0; i < plen; i++)
        u[8 + i] = (uint8_t)(idx * 7 + i);
    u[8 + plen] = '#'; u[9 + plen] = '#';
    return total;
}

int main(void)
{
    uint8_t f[1600], u[1500];
    sniff_pkt_t p;
    sniff_vid_t v;

    // beacon with SSID + DS channel 2
    uint8_t bc[80] = {0x80, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
    memcpy(bc + 10, DRONE, 6); memcpy(bc + 16, DRONE, 6);
    int n = 36;
    const char *ssid = "WE FONE FPV-7ad129";
    bc[n++] = 0; bc[n++] = (uint8_t)strlen(ssid); memcpy(bc + n, ssid, strlen(ssid)); n += strlen(ssid);
    bc[n++] = 3; bc[n++] = 1; bc[n++] = 2;
    bc[24] = 0x40; bc[25] = 0x4b; bc[26] = 0x4c;               // TSF = 5 000 000 us
    assert(sniff_parse(bc, n + 4, "WE FONE FPV", &p) == SNIFF_BEACON);
    assert(p.ssid_match && p.beacon_ch == 2 && memcmp(p.bssid, DRONE, 6) == 0);
    assert(p.tsf_s == 5 && p.ssid_len == 18 && memcmp(p.ssid, ssid, 18) == 0);
    assert(sniff_parse(bc, n + 4, "OTHER", &p) == SNIFF_BEACON && !p.ssid_match);

    // full-size video packet
    int ul = video(u, 9, 3, 1, 1390);
    int fl = data_frame(f, 1, 1234, 8888, u, ul);
    assert(sniff_parse(f, fl, "WE FONE FPV", &p) == SNIFF_DATA);
    assert(p.retry == 1 && p.seq == 1234 && p.udp_dport == 8888 && !p.truncated);
    assert(p.udp_len == ul && memcmp(p.udp, u, ul) == 0);
    assert(sniff_video(p.udp, p.udp_len, &v) == 0);
    assert(v.ctr == 9 && v.cnt == 3 && v.idx == 1 && v.plen == 1390 && v.payload[0] == 7);

    // truncated buffer: flagged, and the '@@' check rejects it
    assert(sniff_parse(f, fl - 200, "WE FONE FPV", &p) == SNIFF_DATA);
    assert(p.truncated && sniff_video(p.udp, p.udp_len, &v) == -1);

    // any sender and direction is parsed; the transmitter (addr2) is reported
    assert(p.ds == 2 && memcmp(p.ta, DRONE, 6) == 0);
    uint8_t other[6] = {1, 2, 3, 4, 5, 6};
    memcpy(f + 10, other, 6);
    f[1] = 0x01;  // ToDS: a client sending video to its AP
    assert(sniff_parse(f, fl, "WE FONE FPV", &p) == SNIFF_DATA);
    assert(p.ds == 1 && memcmp(p.ta, other, 6) == 0 && sniff_video(p.udp, p.udp_len, &v) == 0);
    f[1] = 0x41;  // protected: body is ciphertext, no UDP
    assert(sniff_parse(f, fl, "WE FONE FPV", &p) == SNIFF_DATA && p.prot && p.udp_dport == -1);

    // WDS (4-address) header is 6 bytes longer
    uint8_t w[1600];
    memcpy(w, f, 24); w[1] = 0x03;
    memcpy(w + 24, other, 6);
    memcpy(w + 30, f + 24, fl - 24);
    assert(sniff_parse(w, fl + 6, "WE FONE FPV", &p) == SNIFF_DATA);
    assert(p.ds == 3 && p.udp_dport == 8888 && sniff_video(p.udp, p.udp_len, &v) == 0);

    // '@@' video on a port other than 8888 still validates (the port is not part of detection)
    ul = video(u, 4, 2, 0, 600);
    fl = data_frame(f, 0, 7, 5000, u, ul);
    assert(sniff_parse(f, fl, "WE FONE FPV", &p) == SNIFF_DATA && p.udp_dport == 5000);
    assert(sniff_video(p.udp, p.udp_len, &v) == 0 && v.ctr == 4);

    // non-video payloads that start with '@@' are rejected
    uint8_t junk[40] = {'@', '@', 1, 0, 2, 0, 40, 0};
    assert(sniff_video(junk, 40, &v) == -1);                    // no '##' trailer
    junk[38] = '#'; junk[39] = '#'; junk[4] = 0;
    assert(sniff_video(junk, 40, &v) == -1);                    // cnt 0
    junk[4] = 2; junk[5] = 2;
    assert(sniff_video(junk, 40, &v) == -1);                    // idx >= cnt
    junk[5] = 1;
    assert(sniff_video(junk, 40, &v) == 0);

    // NULL SSID prefix never matches (labels off)
    assert(sniff_parse(bc, 60, NULL, &p) == SNIFF_BEACON && !p.ssid_match);

    // status packet to 8081
    uint8_t st[10] = {0x66, 0x29};
    fl = data_frame(f, 0, 5, 8081, st, 10);
    assert(sniff_parse(f, fl, "WE FONE FPV", &p) == SNIFF_DATA && p.udp_dport == 8081);

    // tracker: out of order + duplicate + abandon
    sniff_frame_t t = {0};
    sniff_vid_t a = {.ctr = 1, .cnt = 3};
    a.idx = 2; assert(sniff_track(&t, &a) == 0);
    a.idx = 0; assert(sniff_track(&t, &a) == 0);
    a.idx = 0; assert(sniff_track(&t, &a) == 0);            // retry duplicate
    a.idx = 1; assert(sniff_track(&t, &a) == SNIFF_COMPLETED);
    a.idx = 1; assert(sniff_track(&t, &a) == 0);            // late retry: no double count
    sniff_vid_t b2 = {.ctr = 2, .cnt = 2, .idx = 0};
    assert(sniff_track(&t, &b2) == 0);                       // previous was done: not abandoned
    sniff_vid_t c = {.ctr = 3, .cnt = 1, .idx = 0};
    assert(sniff_track(&t, &c) == (SNIFF_ABANDONED | SNIFF_COMPLETED));
    sniff_vid_t big = {.ctr = 4, .cnt = 64, .idx = 63};
    assert(sniff_track(&t, &big) == 0 && sniff_full(64) == ~0ULL);

    // snapshot collector
    static uint8_t slots[SNIFF_MAX_PKTS * SNIFF_SLOT];
    uint8_t pay[4] = {1, 2, 3, 4};
    sniff_snap_t s;
    sniff_snap_reset(&s, 1000);
    sniff_vid_t q = {.ctr = 5, .cnt = 3, .payload = pay, .plen = 4};
    q.idx = 0; assert(!sniff_snap_feed(&s, &q, slots, 1010, 250));
    q.idx = 2; assert(!sniff_snap_feed(&s, &q, slots, 1020, 250));   // idx 1 missing
    sniff_vid_t n6 = {.ctr = 6, .cnt = 2, .idx = 0, .payload = pay, .plen = 4};
    assert(!sniff_snap_feed(&s, &n6, slots, 1100, 250));            // too early: frame 5 dropped
    assert(s.ctr == 6 && s.have == 1);
    n6.idx = 1; assert(sniff_snap_feed(&s, &n6, slots, 1110, 250));  // complete
    assert(s.send_cnt == 2 && !s.partial && s.lens[1] == 4 && slots[SNIFF_SLOT] == 1);

    sniff_snap_reset(&s, 2000);
    q.ctr = 7; q.cnt = 4;
    q.idx = 0; sniff_snap_feed(&s, &q, slots, 2010, 250);
    q.idx = 1; sniff_snap_feed(&s, &q, slots, 2011, 250);
    q.idx = 3; sniff_snap_feed(&s, &q, slots, 2012, 250);           // idx 2 missing
    sniff_vid_t n8 = {.ctr = 8, .cnt = 4, .idx = 0, .payload = pay, .plen = 4};
    assert(sniff_snap_feed(&s, &n8, slots, 2300, 250));             // waited long enough: partial
    assert(s.partial && s.send_cnt == 2 && s.ctr == 7);

    sniff_snap_reset(&s, 3000);
    q.ctr = 9; q.idx = 1; sniff_snap_feed(&s, &q, slots, 3010, 250); // joined mid-frame: no prefix
    n8.ctr = 10; assert(!sniff_snap_feed(&s, &n8, slots, 3500, 250) && s.ctr == 10);
    assert(sniff_prefix_len(0xb) == 2 && sniff_prefix_len(~0ULL) == 64);

    // source table: learn, confirm on a whole frame, evict least recently heard
    sniff_src_t tab[SNIFF_MAX_SRC];
    memset(tab, 0, sizeof(tab));
    assert(sniff_src_find(tab, DRONE) == 0);
    sniff_src_t *d = sniff_src_add(tab, DRONE, 2, 100);
    assert(d && d->ch == 2 && d->announce == SNIFF_ANN_NEW && sniff_src_find(tab, DRONE) == d);
    sniff_vid_t sv = {.ctr = 1, .cnt = 2, .plen = 10};
    sv.idx = 0; assert(sniff_src_video(d, &sv) == 0 && !d->confirmed);
    sv.idx = 1; assert(sniff_src_video(d, &sv) == SNIFF_COMPLETED && d->confirmed);
    assert(d->announce == (SNIFF_ANN_NEW | SNIFF_ANN_CONFIRMED) && d->vid == 2 && d->vid_bytes == 20 && d->fdone == 1);
    sv.ctr = 2; sv.idx = 0; sniff_src_video(d, &sv);
    sv.ctr = 3; sniff_src_video(d, &sv);
    assert(d->fabandon == 1);
    sniff_src_seq(d, 10); sniff_src_seq(d, 11); sniff_src_seq(d, 11); sniff_src_seq(d, 14);
    assert(d->seq_new == 3 && d->seq_dup == 1 && d->seq_gap == 2);
    sniff_src_seq(d, 3);                                       // behind 14: a late retry
    assert(d->seq_dup == 2 && d->seq_new == 3);
    d->last_seq = 4094;
    sniff_src_seq(d, 4095); sniff_src_seq(d, 1);               // wraps past 4095, 0 missed
    assert(d->seq_new == 5 && d->seq_gap == 3);
    d->last_seq = 100;
    sniff_src_seq(d, 1100);                                    // stray jump far ahead: counted as a gap once ...
    assert(d->seq_gap == 3 + 999 && d->last_seq == 1100);
    sniff_src_seq(d, 101);                                     // ... then the real stream (far "behind") resyncs
    sniff_src_seq(d, 102);
    assert(d->last_seq == 102 && d->seq_new == 8 && d->seq_dup == 2);
    sniff_src_seq(d, 60);                                      // 42 behind: within the Block Ack window
    assert(d->seq_dup == 3 && d->last_seq == 102);
    // per-TID tracking: the drone's status/ack packets share the video's QoS counter, so
    // hearing them must not look like missed video; other TIDs and non-QoS frames don't count
    sniff_src_clear_counts(d);
    d->last_seq = -1;
    sniff_src_seq_frame(d, 500, 0, 1);                         // video, TID 0
    sniff_src_seq_frame(d, 501, 0, 0);                         // status packet, same TID: heard
    sniff_src_seq_frame(d, 502, 0, 1);
    assert(d->seq_new == 3 && d->seq_gap == 0 && d->vid_tid == 0);
    sniff_src_seq_frame(d, 77, 5, 0);                          // another TID's counter: ignored
    sniff_src_seq_frame(d, 3000, -1, 0);                       // non-QoS (broadcast): ignored
    sniff_src_seq_frame(d, -1, 0, 0);                          // no sequence number
    assert(d->seq_new == 3 && d->seq_gap == 0 && d->last_seq == 502);
    sniff_src_seq_frame(d, 504, 0, 1);                         // 503 really missed
    assert(d->seq_gap == 1);
    sniff_src_seq_frame(d, 40, -1, 1);                         // video moved to non-QoS: restart, no gap
    assert(d->seq_gap == 1 && d->vid_tid == -1 && d->last_seq == 40);
    d->last_seq = 1;
    sniff_src_clear_counts(d);
    assert(d->vid == 0 && d->confirmed && d->last_seq == 1);
    uint8_t m[6] = {9, 9, 9, 9, 9, 0};
    for (int i = 1; i < SNIFF_MAX_SRC; i++) {
        m[5] = i;
        sniff_src_add(tab, m, 2, 100 + i)->last_ms = 200 + i;
    }
    d->last_ms = 150;                                          // drone heard least recently
    m[5] = 99;
    assert(sniff_src_add(tab, m, 3, 300) == d && sniff_src_find(tab, DRONE) == 0);
    assert(!d->confirmed && d->ch == 3 && memcmp(d->mac, m, 6) == 0);

    puts("sniff.h: all tests passed");
    return 0;
}
