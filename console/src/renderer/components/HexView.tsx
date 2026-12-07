// Hex dump with field highlighting on hover and a decoded field list.
import { useState } from "react";
import type { Decoded } from "../../core/decoded.js";

export function HexView({ raw, decoded }: { raw: Uint8Array; decoded: Decoded }) {
  const [hover, setHover] = useState<number | null>(null);
  const inField = (i: number): boolean => {
    const f = hover === null ? null : decoded.fields[hover];
    return !!f && i >= f.off && i < f.off + f.len;
  };
  return (
    <div className="inspector">
      <div className="hex">
        {Array.from(raw).map((b, i) => (
          <span key={i} className={"b" + (inField(i) ? " hl" : "")}>
            {b.toString(16).padStart(2, "0")}
          </span>
        ))}
      </div>
      <div className="fieldlist">
        {decoded.fields.map((f, i) => (
          <FieldRow key={i} onHover={() => setHover(i)} onLeave={() => setHover(null)} name={f.name}
            value={f.value + (f.unit ? " " + f.unit : "")} />
        ))}
      </div>
      {decoded.ok === false && <div className="bad" style={{ marginTop: 6 }}>checksum invalid</div>}
    </div>
  );
}

function FieldRow({ name, value, onHover, onLeave }: {
  name: string; value: string; onHover: () => void; onLeave: () => void;
}) {
  return (
    <>
      <div className="fn" onMouseEnter={onHover} onMouseLeave={onLeave}>{name}</div>
      <div className="fv" onMouseEnter={onHover} onMouseLeave={onLeave}>{value}</div>
    </>
  );
}
