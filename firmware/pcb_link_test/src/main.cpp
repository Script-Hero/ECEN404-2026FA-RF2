// Console PCB bring-up: U3 sends counter frames to U2 over the IO33 trace
// (Serial2, 1 Mbaud, proto.h COBS/CRC framing); U2 counts gaps and errors and
// prints a line per second on UART0 (J2). U3 also runs Wi-Fi promiscuous on
// ch 6 so the 3.3 V rail carries roughly the scanner's load. Nothing transmits.
#include <Arduino.h>
#include "proto.h"

#define LINK_BAUD 1000000
#define PAYLOAD_EXTRA 60
static const uint8_t TYPE_TEST = 0x7F;

static uint8_t pattern(uint32_t ctr, int i) { return (uint8_t)((ctr * 7 + i) & 0xFF); }

#if defined(ROLE_U3_TX)
#include "esp_event.h"
#include "esp_wifi.h"
#include "nvs_flash.h"

static void rx_cb(void *, wifi_promiscuous_pkt_type_t) {}

void setup()
{
    Serial.begin(115200);
    delay(100);
    Serial.println("pcb_link_test u3_tx");
    nvs_flash_init();
    esp_event_loop_create_default();
    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    esp_wifi_init(&cfg);
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    esp_wifi_set_mode(WIFI_MODE_NULL);
    esp_wifi_start();
    esp_wifi_set_promiscuous_rx_cb(rx_cb);
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(6, WIFI_SECOND_CHAN_NONE);
    Serial2.begin(LINK_BAUD, SERIAL_8N1, /*rx=*/32, /*tx=*/33);
}

void loop()
{
    static uint32_t ctr = 0, last_us = 0, last_print = 0;
    static uint16_t seq = 0;
    uint32_t now = micros();
    if (now - last_us >= 1000) {
        last_us = now;
        uint8_t pl[4 + PAYLOAD_EXTRA];
        memcpy(pl, &ctr, 4);
        for (int i = 0; i < PAYLOAD_EXTRA; i++) pl[4 + i] = pattern(ctr, i);
        uint8_t wire[PROTO_MAX_WIRE];
        int n = proto_frame(TYPE_TEST, seq++, pl, sizeof(pl), wire);
        Serial2.write(wire, n);
        ctr++;
    }
    if (millis() - last_print >= 1000) {
        last_print = millis();
        Serial.printf("u3 tx ctr=%lu\n", (unsigned long)ctr);
    }
}

#elif defined(ROLE_U2_RX)
static proto_deframer_t rx;

void setup()
{
    Serial.begin(115200);
    delay(100);
    Serial.println("pcb_link_test u2_rx");
    proto_deframer_init(&rx);
    Serial2.setRxBufferSize(8192);
    Serial2.begin(LINK_BAUD, SERIAL_8N1, /*rx=*/33, /*tx=*/32);
}

void loop()
{
    static uint32_t frames = 0, gaps = 0, bad = 0, last_print = 0, sec_frames = 0;
    static int64_t last_ctr = -1;
    // Read in blocks, and at most ~20 ms per pass: at 1 Mbaud a byte-at-a-time
    // while(available()) loop can't keep up and never reaches the status print.
    static uint8_t blk[512];
    uint32_t t_in = millis();
    int n;
    while (millis() - t_in < 20 && (n = Serial2.read(blk, sizeof(blk))) > 0)
    for (int k = 0; k < n; k++) {
        proto_msg_t m;
        if (!proto_feed(&rx, blk[k], &m)) continue;
        if (m.type != TYPE_TEST || m.pn != 4 + PAYLOAD_EXTRA) { bad++; continue; }
        uint32_t ctr;
        memcpy(&ctr, m.pl, 4);
        bool ok = true;
        for (int i = 0; i < PAYLOAD_EXTRA; i++)
            if (m.pl[4 + i] != pattern(ctr, i)) { ok = false; break; }
        if (!ok) bad++;
        if (last_ctr >= 0 && ctr != (uint32_t)(last_ctr + 1)) gaps++;
        last_ctr = ctr;
        frames++;
        sec_frames++;
    }
    if (millis() - last_print >= 1000) {
        last_print = millis();
        Serial.printf("rx frames=%lu gaps=%lu crc=%lu cobs=%lu bad_payload=%lu rate=%lu/s\n",
                      (unsigned long)frames, (unsigned long)gaps, (unsigned long)rx.crc_errors,
                      (unsigned long)rx.cobs_errors, (unsigned long)bad, (unsigned long)sec_frames);
        sec_frames = 0;
    }
}
#else
#error "build with -DROLE_U3_TX or -DROLE_U2_RX"
#endif
