// nRF24L01+ sniffer for the drone's physical remote (docs/KNOWLEDGE.md §4).
// Raw register driver (no RF24 library) so we can use the "illegal" 2-byte
// address width and arbitrary addresses for promiscuous capture.
//
// Serial commands (one per line, 921600 baud); any input stops a running s/r:
//   i                                   register dump + chip check
//   s <sweeps> <dwell_us> <rate> <lo> <hi>
//       RPD carrier scan: for each channel lo..hi, receiver on for dwell_us,
//       hit if RPD (> -64 dBm) was ever set. Prints one line per <sweeps>
//       sweeps: "S <lo> <hi> <sweeps> c0 c1 ..." (hit counts). Repeats forever.
//   r <rate> <aw> <addrhex> <chans> <dwell_ms> <plen> <crc>
//       Receive. rate 0=250k 1=1M 2=2M; aw 2..5 address bytes (2 is the
//       undocumented SETUP_AW=0 trick); addrhex as written to RX_ADDR_P0
//       (LSByte first, e.g. 550F71 = XN297 preamble); chans "40" or "8-72"
//       or "3,40,70"; dwell_ms per channel when several (0 = stay);
//       plen 1..32; crc 0/1/2 bytes. Prints "P <us> <ch> <hex>" per packet
//       and "R <pkts in last second>" once a second.
#include <Arduino.h>
#include <SPI.h>

static const int PIN_CSN = 22, PIN_SCK = 18, PIN_MISO = 19, PIN_MOSI = 23;
static const int PIN_CE_A = 5, PIN_CE_B = 17;  // wiring notes disagree; drive both

enum : uint8_t {
  R_CONFIG = 0x00, R_EN_AA = 0x01, R_EN_RXADDR = 0x02, R_SETUP_AW = 0x03, R_SETUP_RETR = 0x04,
  R_RF_CH = 0x05, R_RF_SETUP = 0x06, R_STATUS = 0x07, R_RPD = 0x09, R_RX_ADDR_P0 = 0x0A,
  R_RX_PW_P0 = 0x11, R_FIFO_STATUS = 0x17, R_DYNPD = 0x1C, R_FEATURE = 0x1D,
};

static SPISettings spiCfg(8000000, MSBFIRST, SPI_MODE0);

static void ce(bool on) {
  digitalWrite(PIN_CE_A, on);
  digitalWrite(PIN_CE_B, on);
}

static uint8_t cmd(uint8_t c, const uint8_t *out, uint8_t *in, int n) {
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
static uint8_t status() { return cmd(0xFF, nullptr, nullptr, 0); }
static void flushRx() { cmd(0xE2, nullptr, nullptr, 0); }

static void setRate(int rate) {
  // bits 2:1 = 11 (0 dBm, irrelevant for RX); RF_DR_LOW bit5, RF_DR_HIGH bit3
  wreg(R_RF_SETUP, rate == 0 ? 0x26 : rate == 2 ? 0x0E : 0x06);
}

static void baseInit() {
  ce(false);
  wreg(R_CONFIG, 0x00);  // power down while configuring
  wreg(R_EN_AA, 0x00);
  wreg(R_EN_RXADDR, 0x01);
  wreg(R_SETUP_RETR, 0x00);
  wreg(R_DYNPD, 0x00);
  wreg(R_FEATURE, 0x00);
  wreg(R_STATUS, 0x70);
  flushRx();
  cmd(0xE1, nullptr, nullptr, 0);  // flush TX
}

static bool stopRequested() {
  if (!Serial.available()) return false;
  while (Serial.available()) Serial.read();
  return true;
}

static void info() {
  static const uint8_t regs[] = {R_CONFIG, R_EN_AA, R_EN_RXADDR, R_SETUP_AW, R_SETUP_RETR, R_RF_CH,
                                 R_RF_SETUP, R_STATUS, R_RPD, R_RX_PW_P0, R_FIFO_STATUS, R_DYNPD, R_FEATURE};
  Serial.print("I regs");
  for (uint8_t r : regs) Serial.printf(" %02X=%02X", r, rreg(r));
  uint8_t a[5];
  cmd(R_RX_ADDR_P0, nullptr, a, 5);
  Serial.printf(" P0=%02X%02X%02X%02X%02X\n", a[0], a[1], a[2], a[3], a[4]);
  // Chip check: R_SETUP_AW must read back what we write.
  uint8_t old = rreg(R_SETUP_AW);
  wreg(R_SETUP_AW, 0x02);
  bool ok = rreg(R_SETUP_AW) == 0x02;
  wreg(R_SETUP_AW, 0x01);
  ok = ok && rreg(R_SETUP_AW) == 0x01;
  wreg(R_SETUP_AW, old);
  Serial.printf("I chip %s\n", ok ? "ok" : "NOT RESPONDING");
}

static void scan(int sweeps, int dwellUs, int rate, int lo, int hi) {
  if (sweeps < 1) sweeps = 1;
  lo = constrain(lo, 0, 125);
  hi = constrain(hi, lo, 125);
  baseInit();
  setRate(rate);
  wreg(R_SETUP_AW, 0x03);
  wreg(R_CONFIG, 0x03);  // PWR_UP | PRIM_RX, no CRC
  delay(3);
  static uint16_t hits[126];
  for (;;) {
    memset(hits, 0, sizeof hits);
    for (int s = 0; s < sweeps; s++) {
      for (int ch = lo; ch <= hi; ch++) {
        wreg(R_RF_CH, ch);
        ce(true);
        delayMicroseconds(170);  // Tstby2a + AGC settle before R_RPD is valid
        uint32_t t0 = micros();
        bool hit = false;
        // R_RPD is live while CE is high and no packet has latched it.
        do { if (rreg(R_RPD) & 1) { hit = true; break; } } while ((int)(micros() - t0) < dwellUs);
        ce(false);
        if (hit) hits[ch]++;
      }
      if (stopRequested()) { Serial.println("X"); return; }
    }
    Serial.printf("S %d %d %d", lo, hi, sweeps);
    for (int ch = lo; ch <= hi; ch++) Serial.printf(" %u", hits[ch]);
    Serial.println();
  }
}

static int parseChans(const char *s, uint8_t *out) {
  int n = 0;
  while (*s && n < 126) {
    int a = strtol(s, (char **)&s, 10), b = a;
    if (*s == '-') b = strtol(s + 1, (char **)&s, 10);
    for (int c = a; c <= b && n < 126; c++) out[n++] = constrain(c, 0, 125);
    if (*s == ',') s++; else break;
  }
  return n;
}

static void receive(int rate, int aw, const char *addrHex, const char *chanSpec, int dwellMs, int plen, int crc) {
  uint8_t chans[126];
  int nch = parseChans(chanSpec, chans);
  uint8_t addr[5] = {0};
  int alen = strlen(addrHex) / 2;
  for (int i = 0; i < alen && i < 5; i++) {
    char h[3] = {addrHex[2 * i], addrHex[2 * i + 1], 0};
    addr[i] = strtol(h, nullptr, 16);
  }
  aw = constrain(aw, 2, 5);
  plen = constrain(plen, 1, 32);
  if (nch == 0) { Serial.println("E no channels"); return; }
  baseInit();
  setRate(rate);
  wreg(R_SETUP_AW, aw - 2);
  wregs(R_RX_ADDR_P0, addr, 5);
  wreg(R_RX_PW_P0, plen);
  uint8_t cfg = 0x03 | (crc ? 0x08 : 0) | (crc == 2 ? 0x04 : 0);
  wreg(R_CONFIG, cfg);
  delay(3);
  Serial.printf("I rx rate=%d aw=%d addr=%s chans=%d dwell=%d plen=%d crc=%d\n",
                rate, aw, addrHex, nch, dwellMs, plen, crc);
  int ci = 0;
  wreg(R_RF_CH, chans[0]);
  ce(true);
  uint32_t hopAt = millis() + dwellMs, secAt = millis() + 1000, count = 0;
  uint8_t buf[32];
  char line[96];
  for (;;) {
    if (status() & 0x40 || !(rreg(R_FIFO_STATUS) & 1)) {
      uint32_t t = micros();
      while (!(rreg(R_FIFO_STATUS) & 1)) {
        cmd(0x61, nullptr, buf, plen);
        int k = snprintf(line, sizeof line, "P %lu %u ", (unsigned long)t, chans[ci]);
        for (int i = 0; i < plen; i++) k += snprintf(line + k, sizeof line - k, "%02X", buf[i]);
        Serial.println(line);
        count++;
      }
      wreg(R_STATUS, 0x40);
    }
    uint32_t now = millis();
    if (nch > 1 && dwellMs > 0 && (int32_t)(now - hopAt) >= 0) {
      ci = (ci + 1) % nch;
      ce(false);
      wreg(R_RF_CH, chans[ci]);
      ce(true);
      hopAt = now + dwellMs;
    }
    if ((int32_t)(now - secAt) >= 0) {
      Serial.printf("R %lu\n", (unsigned long)count);
      count = 0;
      secAt = now + 1000;
      if (stopRequested()) { ce(false); Serial.println("X"); return; }
    }
  }
}

void setup() {
  Serial.begin(921600);
  pinMode(PIN_CSN, OUTPUT);
  digitalWrite(PIN_CSN, HIGH);
  pinMode(PIN_CE_A, OUTPUT);
  pinMode(PIN_CE_B, OUTPUT);
  ce(false);
  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI, PIN_CSN);
  delay(100);
  Serial.println("I nrf24_sniffer ready");
  info();
}

void loop() {
  static char line[128];
  static int n = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') { if (n < (int)sizeof line - 1) line[n++] = c; continue; }
    line[n] = 0;
    n = 0;
    char op = line[0];
    if (op == 'i') info();
    else if (op == 's') {
      int sw = 1, dw = 300, rate = 1, lo = 0, hi = 125;
      sscanf(line + 1, "%d %d %d %d %d", &sw, &dw, &rate, &lo, &hi);
      scan(sw, dw, rate, lo, hi);
    } else if (op == 'r') {
      int rate = 1, aw = 3, dwell = 0, plen = 32, crc = 0;
      char addr[16] = "550F71", chans[64] = "40";
      sscanf(line + 1, "%d %d %15s %63s %d %d %d", &rate, &aw, addr, chans, &dwell, &plen, &crc);
      receive(rate, aw, addr, chans, dwell, plen, crc);
    } else if (op) Serial.println("E unknown command");
  }
}
