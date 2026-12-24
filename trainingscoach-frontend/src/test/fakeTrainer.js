/**
 * A trainer that exists only in memory, behind the real Web Bluetooth calls.
 *
 * Strict where a real one is strict: a target without control is refused, and
 * commands that overlap raise the error Chrome would. Self-contained, so it can
 * also be injected into a real browser as a string.
 */
export function installFakeTrainer(target = window, { cadenceIn = "ftms" } = {}) {
  const log = [];
  const sim = { log, target: null, control: false, pedalling: false, silent: false, unreachable: false };

  const characteristic = (extra = {}) => {
    const c = new EventTarget();
    c.startNotifications = async () => c;
    c.emit = (bytes) => {
      c.value = new DataView(new Uint8Array(bytes).buffer);
      c.dispatchEvent(new Event("characteristicvaluechanged"));
    };
    return Object.assign(c, extra);
  };

  let writing = false;
  const make = () => {
    const data = characteristic();
    const crank = characteristic();
    const status = characteristic();
    const range = characteristic({ readValue: async () => new DataView(new Uint8Array([0, 0, 0x08, 0x07, 1, 0]).buffer) });
    const control = characteristic({
      writeValueWithResponse: async (value) => {
        if (!device.gatt.connected) throw new Error("GATT Server is disconnected.");
        if (writing) throw new Error("GATT operation already in progress.");
        writing = true;
        await new Promise((r) => setTimeout(r, 1));
        writing = false;
        const bytes = [...value];
        log.push(bytes);
        if (sim.silent) return;
        let result = 1;
        if (bytes[0] === 0x00) sim.control = true;
        else if (!sim.control) result = 5;
        else if (bytes[0] === 0x05) sim.target = bytes[1] | (bytes[2] << 8);
        setTimeout(() => control.emit([0x80, bytes[0], result]), 1);
      },
    });
    return {
      0x1826: { 0x2ad2: data, 0x2ad9: control, 0x2ada: status, 0x2ad8: range },
      0x1818: { 0x2a63: crank },
    };
  };

  let services = make();
  const device = new EventTarget();
  device.name = "KICKR CORE 1234";
  device.gatt = {
    connected: false,
    connect: async () => {
      if (sim.unreachable) throw new Error("Connection attempt failed.");
      services = make(); // like Chrome: old characteristics are void after a drop
      device.gatt.connected = true;
      return {
        getPrimaryService: async (uuid) => {
          if (!services[uuid]) throw new Error("No Services found.");
          return { getCharacteristic: async (c) => { if (!services[uuid][c]) throw new Error("No Characteristics found."); return services[uuid][c]; } };
        },
      };
    },
    disconnect: () => sim.drop(),
  };

  let revs = 65530;
  let ticks = 64000;
  /** One measurement: flags for cadence and power, speed first as the spec has it. */
  sim.measure = () => {
    if (!device.gatt.connected) return;
    const watts = sim.pedalling ? sim.target ?? 90 : 0;
    const rpm = sim.pedalling ? 90 : 0;
    const w = [watts & 0xff, watts >> 8];
    services[0x1826][0x2ad2].emit(cadenceIn === "ftms"
      ? [0x44, 0, 0xb8, 0x0b, (rpm * 2) & 0xff, (rpm * 2) >> 8, ...w]
      : [0x40, 0, 0xb8, 0x0b, ...w]);
    if (sim.pedalling) { revs = (revs + 3) & 0xffff; ticks = (ticks + 2048) & 0xffff; }
    services[0x1818][0x2a63].emit([0x20, 0, ...w, revs & 0xff, revs >> 8, ticks & 0xff, ticks >> 8]);
  };
  sim.loseControl = () => { sim.control = false; services[0x1826][0x2ada].emit([0xff]); };
  sim.drop = () => {
    if (!device.gatt.connected) return;
    device.gatt.connected = false;
    sim.control = false;
    device.dispatchEvent(new Event("gattserverdisconnected"));
  };
  sim.targets = () => log.filter((b) => b[0] === 0x05).map((b) => b[1] | (b[2] << 8));

  Object.defineProperty(target.navigator, "bluetooth", {
    configurable: true,
    value: { requestDevice: async (options) => { sim.requested = options; return device; } },
  });
  return sim;
}
