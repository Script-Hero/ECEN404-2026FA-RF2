// nRF24L01+ receive-only sniffer for the drone's remote link (KNOWLEDGE §4).
// Runs as a FreeRTOS task on core 1: receives XN297 frames, decodes them on-chip
// (xn297.h) to follow the remote's channel hops, and forwards every raw frame as
// NRF_PKT. It never transmits: the radio only ever enters PRIM_RX.
#pragma once
#include <Arduino.h>
#include "proto.h"

class Link;

enum NrfMode { NRF_OFF = 0, NRF_FOLLOW = 1, NRF_FIXED = 2 };

class Nrf {
public:
    void begin(Link *link);          // starts the task on core 1
    bool chipOk() const { return chip_ok_; }
    void command(const proto_msg_t &m);
    // per-second counters, read and cleared by the stats task
    uint32_t takePkts() { uint32_t v = pkts_; pkts_ = 0; return v; }
    uint32_t takeValid() { uint32_t v = valid_; valid_ = 0; return v; }
    int channel() const { return cur_ch_; }

private:
    static void taskTrampoline(void *arg);
    void task();
    void tune(uint8_t ch);

    Link *link_ = nullptr;
    volatile bool chip_ok_ = false;
    struct Request { uint8_t type, len, payload[17]; uint16_t seq; };
    StaticQueue_t request_queue_;
    uint8_t request_storage_[4 * sizeof(Request)];
    QueueHandle_t requests_ = nullptr;
    volatile int cur_ch_ = 52;
    volatile uint32_t pkts_ = 0, valid_ = 0;
};
