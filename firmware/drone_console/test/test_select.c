// Host test for src/select.h (U2's pinned-MAC selection).
#include <assert.h>
#include <stdio.h>
#include "../src/select.h"

static const uint8_t A[6] = {0x78, 0x53, 0xd9, 0x7a, 0xd1, 0x29};
static const uint8_t B[6] = {0x02, 0x00, 0x00, 0x00, 0x00, 0x99};
static const uint8_t PHONE[6] = {0x6e, 0xc4, 0x2e, 0x53, 0x57, 0xc2};
static const uint8_t ZERO[6] = {0};

static void auto_selects_first_confirmed(void)
{
    sel_t s;
    sel_init(&s);
    assert(sel_video(&s, A, 0, 1, 2, 0) == 0 && !s.has);
    assert(sel_video(&s, A, 1, 1, 2, 10) == 1 && s.has && memcmp(s.mac, A, 6) == 0 && s.ch == 2);
    assert(sel_video(&s, B, 1, 1, 2, 20) == 0 && memcmp(s.mac, A, 6) == 0);
    printf("  auto-select first confirmed ok\n");
}

static void video_other_mac_rejected(void)
{
    sel_t s;
    sel_init(&s);
    sel_set(&s, A, 2, 0);
    assert(sel_video(&s, B, 1, 1, 2, 500) == 0);
    assert(s.last_ms == 0);
    printf("  other mac rejected ok\n");
}

static void wifi_filter_by_any_address(void)
{
    sel_t s;
    sel_init(&s);
    assert(sel_wifi_ok(&s, PHONE, B, B) == 1);
    sel_set(&s, A, 2, 0);
    assert(sel_wifi_ok(&s, A, PHONE, PHONE) == 1);
    assert(sel_wifi_ok(&s, PHONE, PHONE, A) == 1);
    assert(sel_wifi_ok(&s, PHONE, A, 0) == 1);
    assert(sel_wifi_ok(&s, PHONE, B, B) == 0);
    assert(sel_wifi_ok(&s, 0, B, 0) == 0);
    printf("  wifi filter ok\n");
}

static void lost_after_5s_and_resumes(void)
{
    sel_t s;
    sel_init(&s);
    sel_set(&s, A, 2, 0);
    assert(sel_video(&s, A, 1, 1, 2, 0) == 1);
    assert(sel_tick(&s, 5000) == 0 && !s.lost);
    assert(sel_tick(&s, 5001) == 1 && s.lost);
    assert(sel_tick(&s, 6000) == 0 && s.lost);
    assert(sel_video(&s, A, 1, 1, 2, 9000) == 1 && !s.lost);
    printf("  lost/resume ok\n");
}

static void no_auto_switch_while_lost(void)
{
    sel_t s;
    sel_init(&s);
    sel_set(&s, A, 2, 0);
    sel_tick(&s, 6000);
    assert(s.lost);
    assert(sel_video(&s, B, 1, 1, 2, 6100) == 0 && memcmp(s.mac, A, 6) == 0);
    assert(sel_scan(&s, B, 11, 2, 0, 6200) == 0 && memcmp(s.mac, A, 6) == 0);
    printf("  no auto-switch ok\n");
}

static void scan_retunes_only_when_lost(void)
{
    sel_t s;
    sel_init(&s);
    sel_set(&s, A, 2, 0);
    sel_video(&s, A, 1, 1, 2, 100);
    assert(sel_scan(&s, A, 9, 2, 0, 200) == 0);
    sel_tick(&s, 5200);
    assert(s.lost);
    assert(sel_scan(&s, A, 9, 2, 1, 5300) == 0);   // manual channel wins
    assert(sel_scan(&s, A, 2, 2, 0, 5300) == 0);   // already there
    assert(sel_scan(&s, A, 9, 2, 0, 5300) == 9);
    printf("  scan retune only when lost ok\n");
}

static void scan_auto_selects_when_empty(void)
{
    sel_t s;
    sel_init(&s);
    assert(sel_scan(&s, A, 7, 1, 1, 0) == 0 && !s.has);   // manual: don't move
    assert(sel_scan(&s, A, 7, 1, 0, 0) == 7 && s.has && memcmp(s.mac, A, 6) == 0);
    printf("  scan auto-select ok\n");
}

static void clear_with_zero_mac(void)
{
    sel_t s;
    sel_init(&s);
    sel_set(&s, A, 2, 0);
    sel_set(&s, ZERO, 0, 10);
    assert(!s.has);
    assert(sel_video(&s, B, 1, 1, 6, 20) == 1 && memcmp(s.mac, B, 6) == 0);
    printf("  clear ok\n");
}

static void set_resets_lost(void)
{
    sel_t s;
    sel_init(&s);
    sel_set(&s, A, 2, 0);
    sel_tick(&s, 6000);
    sel_set(&s, B, 11, 6000);
    assert(!s.lost && s.ch == 11 && s.last_ms == 6000);
    printf("  set resets lost ok\n");
}

// Review finding 3: without a scanner the console must behave as before (no pin).
static void no_auto_select_without_scanner(void)
{
    sel_t s;
    sel_init(&s);
    assert(sel_video(&s, A, 1, 0, 2, 0) == 1 && !s.has);
    assert(sel_video(&s, B, 1, 0, 2, 10) == 1 && !s.has);
    sel_set(&s, A, 2, 20);                         // an explicit pick still pins
    assert(sel_video(&s, B, 1, 0, 2, 30) == 0);
    printf("  no auto-select without scanner ok\n");
}

// Review finding 1: a live selection on a leaked neighbour channel is corrected once
// U3 reports the same other channel twice in a row.
static void scan_corrects_channel_after_two_reports(void)
{
    sel_t s;
    sel_init(&s);
    sel_set(&s, A, 5, 0);
    sel_video(&s, A, 1, 1, 5, 10);
    assert(sel_scan(&s, A, 6, 5, 0, 100) == 0);
    assert(sel_scan(&s, A, 6, 5, 0, 1100) == 6);
    assert(sel_scan(&s, A, 6, 6, 0, 2100) == 0);   // now there
    sel_video(&s, A, 1, 1, 6, 2200);
    assert(sel_scan(&s, A, 7, 6, 0, 3100) == 0);
    assert(sel_scan(&s, A, 8, 6, 0, 4100) == 0);   // inconsistent: no move
    assert(sel_scan(&s, A, 6, 6, 0, 5100) == 0);
    assert(sel_scan(&s, A, 7, 6, 0, 6100) == 0);   // a matching report reset the count
    assert(sel_scan(&s, A, 7, 6, 1, 7100) == 0);   // manual wins
    printf("  scan channel correction ok\n");
}

int main(void)
{
    no_auto_select_without_scanner();
    scan_corrects_channel_after_two_reports();
    auto_selects_first_confirmed();
    video_other_mac_rejected();
    wifi_filter_by_any_address();
    lost_after_5s_and_resumes();
    no_auto_switch_while_lost();
    scan_retunes_only_when_lost();
    scan_auto_selects_when_empty();
    clear_with_zero_mac();
    set_resets_lost();
    printf("test_select: OK\n");
    return 0;
}
