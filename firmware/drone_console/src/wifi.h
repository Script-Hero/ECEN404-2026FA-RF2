// Wi-Fi promiscuous sniffer for the receive-only console. Locks onto a '@@' video
// source (payload-only detection, from firmware/esp32_sniffer v2), forwards each
// overheard non-video UDP packet as WIFI_PKT, and stages video frames for the main
// loop to send as VIDEO_PART/VIDEO_END. Never associates and never transmits.
#pragma once
#include <stdint.h>

class Link;
class Nrf;

namespace wifi {

void begin(Link *link);
void loop(Link *link);                 // channel search/lock + send staged video (call after link.pump)
void second(Link *link, Nrf *nrf, uint32_t t0_ms);  // build+send STATS and SOURCE once per second

void set_channel(int ch);              // 1..13 lock manually, 0 = automatic scan
void set_snaps(bool on);               // video forwarding on/off
void clear_labels();                   // forget the SSID/MAC "known" labels
void selftest(int cnt);                // stage a synthetic video frame (no radio)
void select(const uint8_t mac[6], int ch);  // SELECT_SOURCE: pin one drone (zero mac clears)
void on_scan(const uint8_t mac[6], int ch, bool idle); // a U3 SCAN report (may auto-select / retune)

extern uint32_t loop_max_ms;           // longest loop() pass since last reported (diagnostics)

}  // namespace wifi

// True while U3's scan reports are arriving (main.cpp; always false without SCAN_UPLINK).
bool scan_alive();
