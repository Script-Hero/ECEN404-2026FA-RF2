// nRF24L01+ receive-only driver + survey/manual lock task. Register driver ported from
// firmware/nrf24_sniffer/src/main.cpp (no RF24 library, so we can use the 2-byte
// address trick and arbitrary addresses). Transmit paths are deliberately absent.
#include "nrf.h"
#include "nrf_survey.h"
#include "link.h"
#include <Arduino.h>
#include <SPI.h>

static const int PIN_CSN = 22, PIN_SCK = 18, PIN_MISO = 19, PIN_MOSI = 23;
static const int PIN_CE_A = 5, PIN_CE_B = 17;   // wiring notes disagree; drive both

enum : uint8_t {
    R_CONFIG = 0x00, R_EN_AA = 0x01, R_EN_RXADDR = 0x02, R_SETUP_AW = 0x03, R_SETUP_RETR = 0x04,
    R_RF_CH = 0x05, R_RF_SETUP = 0x06, R_STATUS = 0x07, R_RX_ADDR_P0 = 0x0A, R_RX_PW_P0 = 0x11,
    R_FIFO_STATUS = 0x17, R_DYNPD = 0x1C, R_FEATURE = 0x1D,
};

// Legacy NRF_MODE follow/fixed fallback for the single-controller bench fixture.
static const uint8_t SEARCH_CHANS[] = { 54, 61, 65, 63, 40 };

static SPISettings spiCfg(8000000, MSBFIRST, SPI_MODE0);

static inline void ce(bool on) { digitalWrite(PIN_CE_A, on); digitalWrite(PIN_CE_B, on); }

static uint8_t cmd(uint8_t c, const uint8_t *out, uint8_t *in, int n)
{
    SPI.beginTransaction(spiCfg);
    digitalWrite(PIN_CSN, LOW);
    uint8_t st = SPI.transfer(c);
    for (int i = 0; i < n; i++) {
        uint8_t b = SPI.transfer(out ? out[i] : 0xFF);
        if (in) in[i] = b;
    }
    digitalWrite(PIN_CSN, HIGH);
    SPI.endTransaction();
    return st;
}
static uint8_t rreg(uint8_t r) { uint8_t v; cmd(r & 0x1F, nullptr, &v, 1); return v; }
static void wreg(uint8_t r, uint8_t v) { cmd(0x20 | (r & 0x1F), &v, nullptr, 1); }
static void wregs(uint8_t r, const uint8_t *v, int n) { cmd(0x20 | (r & 0x1F), v, nullptr, n); }

static bool chip_present()
{
    uint8_t old = rreg(R_SETUP_AW);
    wreg(R_SETUP_AW, 0x02);
    bool ok = rreg(R_SETUP_AW) == 0x02;
    wreg(R_SETUP_AW, 0x01);
    ok = ok && rreg(R_SETUP_AW) == 0x01;
    wreg(R_SETUP_AW, old);
    return ok;
}

// Configure for XN297 sniffing: 1 Mbps, aw=3, RX_ADDR_P0 = 550F71 (preamble as
// address), 32-byte payloads, CRC off. PRIM_RX only; the chip never transmits here.
static void rx_config()
{
    static const uint8_t addr[3] = { 0x55, 0x0F, 0x71 };  // LSByte first, = XN297 preamble
    ce(false);
    wreg(R_CONFIG, 0x00);
    wreg(R_EN_AA, 0x00);
    wreg(R_EN_RXADDR, 0x01);
    wreg(R_SETUP_RETR, 0x00);
    wreg(R_DYNPD, 0x00);
    wreg(R_FEATURE, 0x00);
    wreg(R_STATUS, 0x70);
    cmd(0xE2, nullptr, nullptr, 0);          // flush RX
    wreg(R_RF_SETUP, 0x06);                  // 1 Mbps
    wreg(R_SETUP_AW, 0x01);                  // aw = 3
    wregs(R_RX_ADDR_P0, addr, 3);
    wreg(R_RX_PW_P0, 32);
    wreg(R_CONFIG, 0x03);                    // PWR_UP | PRIM_RX, CRC off
    delay(3);
}

void Nrf::tune(uint8_t ch)
{
    ce(false);
    // FIFO entries don't carry a channel number. Stop RX and discard arrivals
    // left after the bounded drain BEFORE changing RF_CH or resuming from OFF.
    delayMicroseconds(350);   // one full 32-byte on-air packet at 1 Mbps
    cmd(0xE2, nullptr, nullptr, 0);
    wreg(R_STATUS, 0x40);
    wreg(R_RF_CH, ch);
    ce(true);
    cur_ch_ = ch;
}

void Nrf::begin(Link *link)
{
    link_ = link;
    pinMode(PIN_CSN, OUTPUT);
    digitalWrite(PIN_CSN, HIGH);
    pinMode(PIN_CE_A, OUTPUT);
    pinMode(PIN_CE_B, OUTPUT);
    ce(false);
    SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_CSN);
    delay(100);
    chip_ok_ = chip_present();
    if (!chip_ok_) {
        link_->log(2, "nrf24 not responding; nRF pane disabled");
        return;
    }
    requests_ = xQueueCreateStatic(4, sizeof(Request), request_storage_, &request_queue_);
    if (xTaskCreatePinnedToCore(taskTrampoline, "nrf", 6144, this, 2, nullptr, 1) != pdPASS) {
        chip_ok_ = false;
        link_->log(2, "could not start nRF receiver");
    }
}

void Nrf::command(const proto_msg_t &m)
{
    bool legacy = m.type == PROTO_NRF_MODE;
    bool valid = legacy ? m.pn >= 1 && m.pn <= 17 && m.pl[0] <= NRF_FIXED
                        : m.pn == 0 || (m.pn == 8 && ns_shape(m.pl));
    if (legacy && valid)
        for (int i = 1; i < m.pn; ++i) if (m.pl[i] >= NS_CHANNELS) valid = false;
    if (!valid || !chip_ok_) {
        // The old bench command accepted disabled/absent hardware as a no-op.
        link_->ack(m.type, m.seq, !valid ? PROTO_ACK_BADARG : legacy ? PROTO_ACK_OK : PROTO_ACK_REFUSED);
        return;
    }
    Request r;
    r.type = m.type;
    r.seq = m.seq;
    r.len = m.pn;
    memcpy(r.payload, m.pl, m.pn);
    if (xQueueSend(requests_, &r, 0) != pdTRUE)
        link_->ack(m.type, m.seq, PROTO_ACK_REFUSED);
}

void Nrf::taskTrampoline(void *arg) { static_cast<Nrf *>(arg)->task(); }

void Nrf::task()
{
    rx_config();
    ns_state_t s;
    ns_init(&s, millis());
    tune(s.ch);
    uint32_t last_report = millis(), last_check = millis();
    bool reported_reset = false;
    uint8_t fixed[16], nfixed = 0, search_i = 0, legacy = NRF_OFF;
    for (;;) {
        uint32_t now = millis();
        bool reset_rx = false;
        Request r;
        if (xQueueReceive(requests_, &r, 0) == pdTRUE) {
            int result = PROTO_ACK_OK;
            if (r.type == PROTO_SELECT_CONTROLLER) {
                result = ns_select(&s, r.payload, r.len, now);
            } else {
                s.mode = NS_LEGACY;
                s.selected = NS_NONE;
                s.following = 0;
                legacy = r.payload[0];
                nfixed = r.len - 1;
                memcpy(fixed, r.payload + 1, nfixed);
                search_i = 0;
                s.ch = nfixed ? fixed[0] : SEARCH_CHANS[0];
                s.tuned = now;
                s.dirty = 1;
            }
            reset_rx = result == PROTO_ACK_OK;
            link_->ack(r.type, r.seq, result);
        }
        // A power glitch on the module (e.g. a jostled jumper) resets it to powered-down
        // defaults while SPI still answers; re-apply the RX setup instead of going deaf.
        if (now - last_check >= 1000) {
            last_check = now;
            bool lost = rreg(R_CONFIG) != 0x03;
            if (lost) { rx_config(); cur_ch_ = 255; }
            if (lost != reported_reset)
                link_->log(lost ? 2 : 0, lost ? "nrf24 lost its config (power glitch?); reconfigured" : "nrf24 config ok again");
            reported_reset = lost;
        }
        ns_tick(&s, now);
        const bool off = s.mode == NS_LEGACY && legacy == NRF_OFF;
        if (s.mode == NS_LEGACY && !off && now - s.tuned >= (legacy == NRF_FIXED ? 20u : 50u)) {
            const uint8_t *list = nfixed ? fixed : SEARCH_CHANS;
            search_i = (search_i + 1) % (nfixed ? nfixed : sizeof(SEARCH_CHANS));
            s.ch = list[search_i];
            s.tuned = now;
        }
        if (off) ce(false);
        else if (reset_rx || cur_ch_ != s.ch) tune(s.ch);

        // Never let a new lock's attributed packet enter the host FIFO ahead
        // of its authoritative snapshot (including when the serial queue fills).
        bool report_due = s.dirty || now - last_report >= NS_REPORT_MS;
        bool forward = true;
        if (report_due) {
            uint8_t report[NS_MAX_REPORT];
            int len = ns_report(&s, now, report);
            forward = link_->send(PROTO_NRF_SURVEY, report, len);
            if (forward) { s.dirty = 0; last_report = now; }
        }
        const uint8_t rx = cur_ch_;
        // A physical FIFO is three deep. Bound the pass even if arrivals keep
        // refilling it; timers, commands and the other tasks must get a turn.
        // TX_EMPTY (0x10) is always set while receiving; 0x00 is an unpowered module's MISO.
        for (int i = 0; !off && i < 3 && (rreg(R_FIFO_STATUS) & 0x11) == 0x10; ++i) {
            uint8_t p[38];
            uint32_t t = micros();
            memcpy(p, &t, 4);
            p[4] = rx;
            p[5] = s.mode == NS_LEGACY ? 0 : 0x08;
            cmd(0x61, nullptr, p + 6, 32);
            wreg(R_STATUS, 0x40);
            pkts_++;
            xn297_frame_t f;
            if (xn297_decode(p + 6, 32, &f)) {
                valid_++;
                p[5] |= 0x01;
                uint8_t before = s.ch;
                if (s.mode != NS_LEGACY) {
                    if (ns_observe(&s, &f, rx, now)) p[5] |= 0x04;
                } else {
                    int hop = ns_heard(&s, &f, rx, now);
                    if (hop >= 0 && legacy == NRF_FOLLOW && rx == s.ch && xn297_is_drone_link(&f)) {
                        s.ch = hop;
                        s.tuned = now;
                    }
                }
                if (s.ch != before) p[5] |= 0x02;
            }
            if (forward) link_->send(PROTO_NRF_PKT, p, sizeof(p));
        }
        if (!off && cur_ch_ != s.ch) tune(s.ch);
        vTaskDelay(1);
    }
}
