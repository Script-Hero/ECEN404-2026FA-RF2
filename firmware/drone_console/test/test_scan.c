// Host test for src/scan.h (the U3 scanner's drone table).
#include <assert.h>
#include <stdio.h>
#include "../src/scan.h"

static const uint8_t A[6] = {0x78, 0x53, 0xd9, 0x7a, 0xd1, 0x29};
static const uint8_t B[6] = {0x02, 0x00, 0x00, 0x00, 0x00, 0x99};

static scan_ent_t *find(scan_ent_t *t, const uint8_t *m)
{
    for (int i = 0; i < SCAN_MAX; i++)
        if (t[i].used && memcmp(t[i].mac, m, 6) == 0) return &t[i];
    return 0;
}

static uint16_t u16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }

static void new_entry_reports_first_channel(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    scan_video(t, A, 3, -50, 0);
    scan_cycle_end(t);
    uint8_t out[64];
    int n = scan_pack(find(t, A), 10, out);
    assert(n == 18);                             // 14 + empty SSID + tsf u32
    assert(memcmp(out, A, 6) == 0);
    assert(out[6] == 3 && (int8_t)out[7] == -50);
    assert(u16(out + 8) == 10 && u16(out + 10) == 1 && out[12] == 1 && out[13] == 0);
    n = scan_pack(find(t, A), 20, out);
    assert(out[12] == 0 && u16(out + 10) == 0);
    printf("  new entry ok\n");
}

static void channel_is_best_rssi_of_cycle(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    scan_video(t, A, 4, -80, 0);
    scan_video(t, A, 6, -45, 100);
    scan_video(t, A, 8, -78, 200);
    scan_cycle_end(t);
    assert(find(t, A)->ch == 6 && find(t, A)->rssi == -45);
    scan_video(t, A, 9, -40, 1600);
    scan_cycle_end(t);
    assert(find(t, A)->ch == 9 && find(t, A)->rssi == -40);
    printf("  best-rssi channel ok\n");
}

static void entry_not_heard_in_cycle_keeps_channel(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    scan_video(t, A, 6, -45, 0);
    scan_cycle_end(t);
    scan_cycle_end(t);
    assert(find(t, A)->ch == 6 && find(t, A)->rssi == -45);
    printf("  silent cycle keeps channel ok\n");
}

static void expires_after_8s(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    scan_video(t, A, 6, -45, 0);
    scan_expire(t, 7999);
    assert(find(t, A));
    scan_expire(t, 8001);
    assert(!find(t, A));
    printf("  expiry ok\n");
}

static void beacon_labels_only_known(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    scan_beacon(t, B, "SomeOtherAP", 11, 6, 50, -60, 0, 0);
    assert(!find(t, B));                         // not a drone SSID, no video: not listed
    scan_video(t, A, 2, -50, 0);
    scan_beacon(t, A, "WE FONE FPV-7ad129", 18, 0, 0, -50, 0, 1);
    uint8_t out[64];
    int n = scan_pack(find(t, A), 0, out);
    assert(n == 18 + 18 && out[13] == 18 && memcmp(out + 14, "WE FONE FPV-7ad129", 18) == 0);
    printf("  beacon label ok\n");
}

static uint32_t u32(const uint8_t *p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }

// A drone that is on but not streaming is listed from its beacon alone, at once, on the
// channel the beacon names, flagged idle, with its uptime; it lives 45 s between beacons
// and turns into a normal entry when video starts.
static void idle_drone_from_beacon(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    scan_beacon(t, A, "WE FONE FPV-7ad129", 18, 2, 321, -47, 1000, 1);
    scan_ent_t *e = find(t, A);
    assert(e && e->ready && !e->has_video);
    uint8_t out[64];
    int n = scan_pack(e, 1500, out);
    assert(n == 18 + 18 && out[6] == 2 && (int8_t)out[7] == -47);
    assert(out[12] == (SCAN_F_NEW | SCAN_F_IDLE) && u16(out + 10) == 0);
    assert(u32(out + 14 + 18) == 321);
    scan_expire(t, 1000 + SCAN_EXPIRE_MS + 1);
    assert(find(t, A));                          // beacons are sparse: idle entries live longer
    scan_video(t, A, 3, -70, 20000);             // leakage on ch 3, but the beacon said ch 2
    scan_cycle_end(t);
    n = scan_pack(e, 20010, out);
    assert(out[6] == 2 && out[12] == SCAN_F_NEW && u16(out + 10) == 1);   // new again: it started streaming
    scan_pack(e, 20020, out);
    assert(out[12] == 0);
    scan_expire(t, 20000 + SCAN_EXPIRE_MS + 1);
    assert(!find(t, A));                         // a streaming entry expires on the short timer
    scan_beacon(t, A, "WE FONE FPV-7ad129", 18, 2, 400, -47, 30000, 1);
    scan_expire(t, 30000 + SCAN_IDLE_EXPIRE_MS + 1);
    assert(!find(t, A));
    printf("  idle drone from beacon ok\n");
}

// A full table gives up a beacon-only entry before a streaming one.
static void eviction_prefers_idle(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    uint8_t m[6] = {2, 0, 0, 0, 0, 0};
    for (int i = 0; i < SCAN_MAX - 1; i++) { m[5] = (uint8_t)i; scan_video(t, m, 1, -60, (uint32_t)i); }
    scan_beacon(t, A, "WE FONE FPV-x", 13, 2, 1, -50, 5000, 1);   // newest, but idle
    scan_video(t, B, 1, -60, 5001);
    assert(!find(t, A) && find(t, B));
    m[5] = 0;
    assert(find(t, m));
    printf("  eviction prefers idle ok\n");
}

static void full_table_evicts_oldest(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    uint8_t m[6] = {2, 0, 0, 0, 0, 0};
    for (int i = 0; i <= SCAN_MAX; i++) { m[5] = (uint8_t)i; scan_video(t, m, 1, -60, (uint32_t)i); }
    m[5] = 0;
    assert(!find(t, m));
    for (int i = 1; i <= SCAN_MAX; i++) { m[5] = (uint8_t)i; assert(find(t, m)); }
    printf("  eviction ok\n");
}

static void idle_ms_capped(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    scan_video(t, A, 2, -50, 1000);
    uint8_t out[64];
    scan_pack(find(t, A), 71000, out);
    assert(u16(out + 8) == 65535);
    printf("  idleMs cap ok\n");
}

static void beacon_ssid_extract(void)
{
    uint8_t f[80];
    memset(f, 0, sizeof(f));
    f[0] = 0x80;                                  // beacon
    memcpy(f + 16, A, 6);                         // addr3 = BSSID
    int o = 24 + 12;
    f[o] = 0; f[o + 1] = 18; memcpy(f + o + 2, "WE FONE FPV-7ad129", 18);
    const char *ssid = 0;
    int n = -1;
    assert(scan_beacon_ssid(f, o + 2 + 18, &ssid, &n) == 1);
    assert(n == 18 && memcmp(ssid, "WE FONE FPV-7ad129", 18) == 0);
    assert(scan_beacon_ssid(f, o + 5, &ssid, &n) == 0);   // IE runs past the buffer
    f[0] = 0x88;                                  // not a beacon
    assert(scan_beacon_ssid(f, o + 2 + 18, &ssid, &n) == 0);
    printf("  beacon ssid extract ok\n");
}

// Review finding 1: the first report must already carry the best-RSSI channel, not
// the neighbour U3 happened to hear first while hopping upward.
static void fresh_entry_not_ready_until_cycle_end(void)
{
    scan_ent_t t[SCAN_MAX];
    scan_init(t);
    scan_video(t, A, 5, -75, 0);                 // leakage on ch 5
    assert(!find(t, A)->ready);
    scan_video(t, A, 6, -40, 120);               // the real channel
    scan_cycle_end(t);
    assert(find(t, A)->ready);
    uint8_t out[64];
    scan_pack(find(t, A), 200, out);
    assert(out[6] == 6 && out[12] == 1);
    printf("  not ready until cycle end ok\n");
}

int main(void)
{
    idle_drone_from_beacon();
    eviction_prefers_idle();
    fresh_entry_not_ready_until_cycle_end();
    beacon_ssid_extract();
    new_entry_reports_first_channel();
    channel_is_best_rssi_of_cycle();
    entry_not_heard_in_cycle_keeps_channel();
    expires_after_8s();
    beacon_labels_only_known();
    full_table_evicts_oldest();
    idle_ms_capped();
    printf("test_scan: OK\n");
    return 0;
}
