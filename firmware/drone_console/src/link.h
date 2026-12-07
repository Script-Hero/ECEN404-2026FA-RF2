// Serial link for the receive-only console: builds device->host messages
// (docs/console_protocol.md) and pushes them, framed, through the priority queue.
// The Wi-Fi callback (core 0) and the nRF task (core 1) both call these, so every
// push is wrapped in a portMUX critical section. loop() drains the queue to Serial.
//
// Small messages (stats, sources, Wi-Fi, nRF, acks, log) go through the queue.
// Bulky video is staged separately (wifi.cpp) and written a part at a time with the
// TX room left after each pump(), so small messages keep going out between video
// parts and loop() never blocks on Serial.
#pragma once
#include <Arduino.h>
#include "proto.h"
#include "txq.h"
#include "driver/uart.h"

// One shared queue arena. ~16 KB holds a healthy backlog of small messages while
// leaving plenty of heap for the Wi-Fi/video buffers.
#ifndef LINK_QUEUE_BYTES
#define LINK_QUEUE_BYTES 16384
#endif

// Serial.availableForWrite() doesn't track the IDF TX ring's real fill: measured on
// the board, it kept reporting ~6.8 KB free while every 1.4 KB video write blocked
// ~14.6 ms (a full buffer draining at line rate). So Link estimates the TX backlog
// itself: bytes written minus what the line has sent since, at a slightly
// slightly conservative 98 % of the line rate (8N1 = 10 bits/byte), reset to 0 whenever the UART
// reports it has drained. Writers keep the backlog under LINK_TX_BUDGET, well below
// the ~5.6 KB where writes were measured to start blocking, so loop() never stalls.
#define LINK_TX_BUDGET 4096
// 3 Mbaud needs the FT232R on the console PCB (the devkit's CP2102 fails above 921600),
// so the esp32dev env builds with -DLINK_BAUD=921600. The hosts pick the rate from the
// USB id (console/src/renderer/transport.ts, tools/console_proto.py link_baud()).
#ifndef LINK_BAUD
#define LINK_BAUD 3000000
#endif
#define LINK_TX_BYTES_PER_MS (LINK_BAUD / 10 * 98 / 100 / 1000)

class Link {
public:
    void begin()
    {
        Serial.setTxBufferSize(8192);
        Serial.begin(LINK_BAUD);
        txq_init(&q_, arena_, sizeof(arena_));
        mux_ = portMUX_INITIALIZER_UNLOCKED;
        tx_seq_ = 0;
        backlog_ = 0;
        drain_us_ = micros();
    }

    // Bytes that can be written to Serial now without blocking (loop() context only).
    int txRoom()
    {
        uint32_t now = micros();
        line_idle_ = uart_wait_tx_done(UART_NUM_0, 0) == ESP_OK;
        if (line_idle_) {
            backlog_ = 0;                    // line idle: nothing left in flight
            drain_us_ = now;
        } else {
            uint32_t sent = (now - drain_us_) * LINK_TX_BYTES_PER_MS / 1000;
            if (sent > 0) {
                backlog_ = sent >= (uint32_t)backlog_ ? 0 : backlog_ - (int)sent;
                drain_us_ += sent * 1000 / LINK_TX_BYTES_PER_MS;
            }
        }
        return LINK_TX_BUDGET - backlog_;
    }

    // Write already-framed bytes to Serial and count them against the budget.
    void write(const uint8_t *d, int n)
    {
        if (backlog_ == 0)
            drain_us_ = micros();            // drain starts from this write
        Serial.write(d, n);
        backlog_ += n;
    }

    // Frame a message and enqueue it. Safe from either core. Returns false if dropped.
    bool send(uint8_t type, const uint8_t *payload, int len)
    {
        // The frame is built in member buffers under the lock: callers are the Wi-Fi
        // task and the 4 KB nRF task, and 3.2 KB of locals here left them little stack.
        portENTER_CRITICAL(&mux_);
        int wn = proto_frame_buf(type, tx_seq_++, payload, len, send_wire_, send_body_);
        bool ok = txq_push(&q_, send_wire_, wn);
        portEXIT_CRITICAL(&mux_);
        return ok;
    }

    void log(uint8_t level, const char *text)
    {
        uint8_t buf[160];
        int n = (int)strlen(text);
        if (n > (int)sizeof(buf) - 1)
            n = sizeof(buf) - 1;
        buf[0] = level;
        memcpy(buf + 1, text, n);
        send(PROTO_LOG, buf, n + 1);
    }

    void ack(uint8_t cmd, uint16_t cmd_seq, uint8_t result)
    {
        uint8_t p[4] = { cmd, (uint8_t)(cmd_seq & 0xFF), (uint8_t)(cmd_seq >> 8), result };
        send(PROTO_CMD_ACK, p, 4);
    }

    // Drain queued small messages to Serial while they fit in the TX budget. Call
    // often from loop(); a message that doesn't fit stays queued for the next pass.
    // Returns the TX room left afterwards (for video pacing).
    int pump()
    {
        uint8_t msg[PROTO_MAX_WIRE];
        for (;;) {
            int room = txRoom(), n;
            portENTER_CRITICAL(&mux_);
            n = txq_peek_len(&q_);
            if (n > 0 && n <= room)
                n = txq_pop(&q_, msg, sizeof(msg));
            else if (n > (int)sizeof(msg))
                n = txq_pop(&q_, msg, sizeof(msg));   // can't happen: discard, stay aligned
            else
                n = 0;
            portEXIT_CRITICAL(&mux_);
            if (n <= 0)
                break;
            write(msg, n);
        }
        return txRoom();
    }

    // Whether the UART was idle at the last txRoom() call (throughput diagnostics).
    bool lineIdle() const { return line_idle_; }

    uint32_t drops()
    {
        portENTER_CRITICAL(&mux_);
        uint32_t d = q_.drops;
        portEXIT_CRITICAL(&mux_);
        return d;
    }

private:
    txq_t q_;
    uint8_t arena_[LINK_QUEUE_BYTES];
    portMUX_TYPE mux_;
    uint16_t tx_seq_;
    int backlog_;                            // estimated bytes still in the TX path
    uint32_t drain_us_;                      // when backlog_ was last drained down to
    bool line_idle_ = false;
    uint8_t send_wire_[PROTO_MAX_WIRE];      // send() scratch, used under mux_
    uint8_t send_body_[PROTO_MAX_BODY + 8];
};
