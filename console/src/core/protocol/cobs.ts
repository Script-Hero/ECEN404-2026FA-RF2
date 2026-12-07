// Consistent Overhead Byte Stuffing. Mirrors tools/console_proto.py and
// firmware/drone_console/src/proto.h. Encoded output never contains a 0x00; the
// framing layer appends a 0x00 delimiter after each encoded frame.
export function cobsEncode(data: Uint8Array): Uint8Array {
  const out: number[] = [0]; // placeholder for the first code byte
  let codeI = 0;
  let code = 1;
  for (const b of data) {
    if (b === 0) {
      out[codeI] = code;
      codeI = out.length;
      out.push(0);
      code = 1;
    } else {
      out.push(b);
      if (++code === 0xff) {
        out[codeI] = code;
        codeI = out.length;
        out.push(0);
        code = 1;
      }
    }
  }
  out[codeI] = code;
  return Uint8Array.from(out);
}

// Decode one COBS block. Throws on malformed input (a zero inside, or a block that
// overruns the chunk).
export function cobsDecode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < data.length) {
    const code = data[i];
    if (code === 0) throw new Error("zero byte inside COBS data");
    i++;
    if (i + code - 1 > data.length) throw new Error("COBS block overruns the chunk");
    for (let k = 0; k < code - 1; k++) out.push(data[i + k]);
    i += code - 1;
    if (code < 0xff && i < data.length) out.push(0);
  }
  return Uint8Array.from(out);
}
