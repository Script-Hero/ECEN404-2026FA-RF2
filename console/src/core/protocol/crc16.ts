// CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF). Mirrors tools/console_proto.py
// and firmware/drone_console/src/proto.h.
export function crc16(data: Uint8Array, crc = 0xffff): number {
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc & 0xffff;
}
