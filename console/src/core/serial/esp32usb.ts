// The ESP32 dev boards we support, by USB vendor:product id. Shared by the main
// process (Electron's select-serial-port) and the renderer (Web Serial getPorts),
// so the app only ever opens the ESP32, never another serial port (e.g. Bluetooth).
export const ESP32_USB: readonly { vendorId: number; productId: number }[] = [
  { vendorId: 0x10c4, productId: 0xea60 }, // CP2102 (our board)
  { vendorId: 0x1a86, productId: 0x7523 }, // CH340 fallback
  { vendorId: 0x1a86, productId: 0x55d4 }, // CH9102
  { vendorId: 0x0403, productId: 0x6001 }, // FTDI FT232R (external adapter on the console PCB's J2)
];

export function isEsp32Usb(vendorId: number | undefined, productId: number | undefined): boolean {
  return ESP32_USB.some((id) => id.vendorId === vendorId && id.productId === productId);
}

// Electron lists ports with vendorId/productId as decimal strings ("4292" = 0x10c4).
export interface ElectronSerialPort {
  portId: string;
  portName?: string;
  displayName?: string;
  serialNumber?: string;
  vendorId?: string;
  productId?: string;
}

// Every ESP32 in an Electron port list, in list order.
export function esp32Ports(ports: ElectronSerialPort[]): ElectronSerialPort[] {
  const dec = (s?: string) => (s === undefined || s === "" ? undefined : Number.parseInt(s, 10));
  return ports.filter((p) => isEsp32Usb(dec(p.vendorId), dec(p.productId)));
}

// The portId to grant, or "" (Electron then rejects requestPort) if no ESP32 is present.
export function pickEsp32PortId(ports: ElectronSerialPort[]): string {
  return esp32Ports(ports)[0]?.portId ?? "";
}

// What the port picker shows the user when more than one ESP32 is plugged in.
export interface PortChoice {
  portId: string;
  name: string; // tty name, e.g. ttyUSB0
  detail: string; // chip / USB serial number, to tell boards apart
}

export function portChoice(p: ElectronSerialPort): PortChoice {
  const detail = [p.displayName, p.serialNumber && `s/n ${p.serialNumber}`].filter(Boolean).join(", ");
  return { portId: p.portId, name: p.portName ?? p.portId, detail };
}
