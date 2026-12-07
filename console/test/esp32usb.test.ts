import { describe, it, expect } from "vitest";
import { isEsp32Usb, pickEsp32PortId, esp32Ports, portChoice } from "../src/core/serial/esp32usb.js";

describe("ESP32 USB matching", () => {
  it("matches the CP2102 by numeric id", () => {
    expect(isEsp32Usb(0x10c4, 0xea60)).toBe(true);
    expect(isEsp32Usb(0x1a86, 0x7523)).toBe(true);
    expect(isEsp32Usb(0x0403, 0x6001)).toBe(true); // FT232R on the console PCB
    expect(isEsp32Usb(0x10c4, 0x1234)).toBe(false);
    expect(isEsp32Usb(undefined, undefined)).toBe(false);
  });

  // Electron's select-serial-port list gives ids as decimal strings ("4292" = 0x10c4).
  it("picks the CP2102 from an Electron port list, not a Bluetooth port listed first", () => {
    const ports = [
      { portId: "bt", portName: "rfcomm0" },
      { portId: "esp", portName: "ttyUSB0", vendorId: "4292", productId: "60000" },
    ];
    expect(pickEsp32PortId(ports)).toBe("esp");
  });

  it("returns empty (no fallback to an arbitrary port) when no ESP32 is present", () => {
    expect(pickEsp32PortId([{ portId: "bt", portName: "rfcomm0" }])).toBe("");
    expect(pickEsp32PortId([])).toBe("");
  });

  it("lists every ESP32 when two boards are plugged in", () => {
    const ports = [
      { portId: "a", portName: "ttyUSB0", vendorId: "4292", productId: "60000", serialNumber: "0001" },
      { portId: "bt", portName: "rfcomm0" },
      { portId: "b", portName: "ttyUSB1", vendorId: "6790", productId: "29987" },
    ];
    expect(esp32Ports(ports).map((p) => p.portId)).toEqual(["a", "b"]);
    expect(portChoice(ports[0])).toEqual({ portId: "a", name: "ttyUSB0", detail: "s/n 0001" });
  });
});
