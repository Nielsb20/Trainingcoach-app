/**
 * trainer.js — the Bluetooth side of an ERG ride.
 *
 * Speaks FTMS (Fitness Machine Service), the open standard for controllable
 * trainers, so nothing here is specific to one brand. ERG mode in FTMS is a
 * single command: "hold this many watts". The trainer does the regulating;
 * this file only makes sure the right number arrives and stays in force.
 *
 * Parsing is kept as plain functions so it can be tested without a radio.
 */

export const FTMS = 0x1826;
const INDOOR_BIKE_DATA = 0x2ad2;
const CONTROL_POINT = 0x2ad9;
const MACHINE_STATUS = 0x2ada;
const POWER_RANGE = 0x2ad8;
const CYCLING_POWER = 0x1818;
const POWER_MEASUREMENT = 0x2a63;
const HEART_RATE = 0x180d;
const HEART_RATE_MEASUREMENT = 0x2a37;

const OP_REQUEST_CONTROL = 0x00;
const OP_TARGET_POWER = 0x05;
const OP_START = 0x07;
const OP_STOP = 0x08;
const OP_RESPONSE = 0x80;
const RESULT_OK = 0x01;
const RESULT_NOT_PERMITTED = 0x05;
const STATUS_CONTROL_LOST = 0xff;

const RESPONSE_TIMEOUT_MS = 4000;
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000];
const MAX_RECONNECTS = 40;

/* ------------------------------- parsing ------------------------------- */

/**
 * Indoor Bike Data: a flags field followed by only the fields it announces.
 * Every field in front of power has to be stepped over, present or not.
 */
export function parseIndoorBikeData(view) {
  const flags = view.getUint16(0, true);
  let i = 2;
  const out = {};
  // Bit 0 is inverted: 0 means speed IS present.
  if (!(flags & 0x01)) i += 2;
  if (flags & 0x02) i += 2;
  if (flags & 0x04) { out.cadence = Math.round(view.getUint16(i, true) / 2); i += 2; }
  if (flags & 0x08) i += 2;
  if (flags & 0x10) i += 3;
  if (flags & 0x20) i += 2;
  if (flags & 0x40) { out.power = Math.max(0, view.getInt16(i, true)); i += 2; }
  if (flags & 0x80) i += 2;
  if (flags & 0x100) i += 5;
  if (flags & 0x200) { const hr = view.getUint8(i); if (hr > 0) out.hr = hr; }
  return out;
}

/** Cumulative crank counter from Cycling Power, or null if not included. */
export function parseCrank(view) {
  const flags = view.getUint16(0, true);
  if (!(flags & 0x20)) return null;
  let i = 4;
  if (flags & 0x01) i += 1;
  if (flags & 0x04) i += 2;
  if (flags & 0x10) i += 6;
  return { revs: view.getUint16(i, true), time: view.getUint16(i + 2, true) };
}

/** Cadence between two crank readings; both counters roll over at 65536. */
export function cadenceBetween(prev, next) {
  const revs = (next.revs - prev.revs) & 0xffff;
  const ticks = (next.time - prev.time) & 0xffff;
  if (!revs || !ticks) return null;
  const rpm = Math.round((revs * 1024 * 60) / ticks);
  return rpm <= 250 ? rpm : null;
}

export function parseHeartRate(view) {
  const hr = view.getUint8(0) & 0x01 ? view.getUint16(1, true) : view.getUint8(1);
  return hr > 0 ? hr : null;
}

/* ------------------------------- support ------------------------------- */

/**
 * Can this browser reach a trainer at all? The two "no"s need different
 * advice: on plain http the browser hides Bluetooth and a setting fixes it,
 * while Safari and Firefox do not have it in any setting.
 */
export function bluetoothSupport() {
  if (navigator.bluetooth) return "ok";
  if (!window.isSecureContext && /Chrome|Chromium|Edg/.test(navigator.userAgent)) return "onveilig";
  return "geen";
}

/* ------------------------------- trainer ------------------------------- */

export class Trainer {
  /**
   * @param onData   called with { power?, cadence?, hr? } on every measurement
   * @param onStatus called with (status, message): "verbinden" | "verbonden" |
   *                 "herverbinden" | "weg", or "geen-besturing" when the
   *                 trainer refuses commands
   */
  constructor({ onData, onStatus }) {
    this.onData = onData;
    this.onStatus = onStatus;
    this.device = null;
    this.control = null;
    this.range = { min: 0, max: 2000 };
    this.wanted = null;
    this.sent = null;
    this.busy = false;
    this.failures = 0;
    this.pending = null;
    this.queue = Promise.resolve();
    this.hasControl = false;
    this.opened = false;
    this.reconnecting = false;
    this.closing = false;
    this.onDisconnect = () => this.handleDisconnect();
  }

  get name() {
    return this.device?.name || "Trainer";
  }

  /** Must be called from a click: the browser shows its own device chooser. */
  async connect() {
    this.device = await navigator.bluetooth.requestDevice({
      // By name as well, because not every firmware advertises the service.
      filters: [{ services: [FTMS] }, { namePrefix: "KICKR" }, { namePrefix: "Wahoo" }],
      optionalServices: [FTMS, CYCLING_POWER, HEART_RATE],
    });
    this.device.addEventListener("gattserverdisconnected", this.onDisconnect);
    this.onStatus("verbinden");
    try {
      await this.open();
    } catch (err) {
      await this.close();
      throw err;
    }
    this.opened = true;
    this.onStatus("verbonden");
  }

  async open() {
    const server = await this.device.gatt.connect();
    let service;
    try {
      service = await server.getPrimaryService(FTMS);
    } catch {
      throw new Error("Dit apparaat laat zich niet aansturen via het standaardprotocol (FTMS). Kies je trainer zelf, en werk zo nodig de firmware bij in de Wahoo-app.");
    }

    try {
      const v = await (await service.getCharacteristic(POWER_RANGE)).readValue();
      this.range = { min: v.getInt16(0, true), max: v.getInt16(2, true) };
    } catch {
      /* optional characteristic: keep the wide default */
    }

    const data = await service.getCharacteristic(INDOOR_BIKE_DATA);
    let ftmsCadence = null;
    let crankCadence = null;
    data.addEventListener("characteristicvaluechanged", (e) => {
      const d = parseIndoorBikeData(e.target.value);
      if (d.cadence !== undefined) ftmsCadence = d.cadence;
      // Some trainers send cadence only through Cycling Power, or a constant 0
      // here, so a non-zero reading from either source wins.
      const cadence = ftmsCadence || crankCadence || ftmsCadence;
      this.onData(cadence === null ? d : { ...d, cadence });
    });
    await data.startNotifications();

    try {
      const cps = await server.getPrimaryService(CYCLING_POWER);
      const measurement = await cps.getCharacteristic(POWER_MEASUREMENT);
      let prev = null;
      let lastTurn = 0;
      measurement.addEventListener("characteristicvaluechanged", (e) => {
        const crank = parseCrank(e.target.value);
        if (!crank) return;
        const rpm = prev ? cadenceBetween(prev, crank) : null;
        prev = crank;
        if (rpm) { crankCadence = rpm; lastTurn = Date.now(); }
        else if (Date.now() - lastTurn > 3000) crankCadence = 0;
      });
      await measurement.startNotifications();
    } catch {
      /* only a fallback for cadence */
    }

    // A strap paired with the trainer itself is passed on. Some put it in the
    // bike data above, others offer it as a heart rate service of their own.
    try {
      const strap = await (await server.getPrimaryService(HEART_RATE)).getCharacteristic(HEART_RATE_MEASUREMENT);
      strap.addEventListener("characteristicvaluechanged", (e) => {
        const hr = parseHeartRate(e.target.value);
        if (hr) this.onData({ hr });
      });
      await strap.startNotifications();
    } catch {
      /* no strap behind this trainer */
    }

    const control = await service.getCharacteristic(CONTROL_POINT);
    control.addEventListener("characteristicvaluechanged", (e) => {
      const v = e.target.value;
      if (v.byteLength >= 3 && v.getUint8(0) === OP_RESPONSE && this.pending?.op === v.getUint8(1)) {
        this.pending.resolve(v.getUint8(2));
      }
    });
    await control.startNotifications();

    try {
      const status = await service.getCharacteristic(MACHINE_STATUS);
      status.addEventListener("characteristicvaluechanged", (e) => {
        // Another app took over. Forget what was sent, so the next tick claims
        // control back instead of assuming the target still holds.
        if (e.target.value.getUint8(0) === STATUS_CONTROL_LOST) { this.sent = null; this.hasControl = false; }
      });
      await status.startNotifications();
    } catch {
      /* optional */
    }

    this.control = control;
    this.sent = null;
    this.failures = 0;
    await this.takeControl();
  }

  async takeControl() {
    const result = await this.command([OP_REQUEST_CONTROL]);
    if (result !== RESULT_OK) throw new Error("De trainer geeft de besturing niet vrij. Sluit andere apps die ermee verbonden zijn, zoals ROUVY of Zwift.");
    // Some trainers only regulate after "start", others refuse it as
    // superfluous. Either answer is fine.
    await this.command([OP_START]).catch(() => {});
    this.hasControl = true;
  }

  /**
   * Writes one command and waits for the trainer to answer it. Queued, because
   * the trainer handles one at a time and answers carry only the opcode.
   */
  command(bytes) {
    const run = this.queue.then(() => this.write(bytes));
    this.queue = run.catch(() => {});
    return run;
  }

  async write(bytes) {
    const control = this.control;
    if (!control) throw new Error("De trainer is niet verbonden.");
    let timer;
    const answer = new Promise((resolve, reject) => {
      this.pending = { op: bytes[0], resolve, reject };
      timer = setTimeout(() => reject(new Error("De trainer antwoordt niet.")), RESPONSE_TIMEOUT_MS);
    });
    // The write itself can fail first; without this the abandoned answer would
    // surface as an unhandled rejection.
    answer.catch(() => {});
    try {
      const value = new Uint8Array(bytes);
      if (control.writeValueWithResponse) await control.writeValueWithResponse(value);
      else await control.writeValue(value);
      return await answer;
    } finally {
      clearTimeout(timer);
      this.pending = null;
    }
  }

  /**
   * Sets the ERG target. Cheap to call every tick: only a changed value goes
   * out, one at a time, and a failed one is retried by the next call.
   */
  setTarget(watts) {
    this.wanted = Math.round(Math.min(this.range.max, Math.max(this.range.min, watts)));
    return this.pump();
  }

  async pump() {
    if (this.busy || !this.control) return;
    this.busy = true;
    try {
      while (this.control && this.wanted !== this.sent) {
        const watts = this.wanted;
        if (!this.hasControl) await this.takeControl();
        const result = await this.command([OP_TARGET_POWER, watts & 0xff, (watts >> 8) & 0xff]);
        if (result !== RESULT_OK) {
          if (result === RESULT_NOT_PERMITTED) this.hasControl = false;
          throw new Error(`De trainer weigert ${watts} W (code ${result}).`);
        }
        this.sent = watts;
        if (this.failures >= 3) this.onStatus("verbonden");
        this.failures = 0;
      }
    } catch (err) {
      this.failures += 1;
      // One missed command is noise, the next tick repeats it. Three in a row
      // means the resistance no longer follows the plan, and you should know.
      if (this.failures === 3 && this.control) this.onStatus("geen-besturing", err.message);
    } finally {
      this.busy = false;
    }
  }

  async handleDisconnect() {
    this.control = null;
    this.hasControl = false;
    this.pending?.reject(new Error("Verbinding verbroken."));
    if (this.closing || this.reconnecting || !this.opened) return;
    this.reconnecting = true;
    this.onStatus("herverbinden");
    for (let n = 0; n < MAX_RECONNECTS && !this.closing; n += 1) {
      await new Promise((r) => setTimeout(r, RECONNECT_DELAYS_MS[Math.min(n, RECONNECT_DELAYS_MS.length - 1)]));
      if (this.closing) break;
      try {
        await this.open();
        this.reconnecting = false;
        this.onStatus("verbonden");
        this.pump();
        return;
      } catch {
        this.control = null;
      }
    }
    this.reconnecting = false;
    if (!this.closing) this.onStatus("weg");
  }

  /** Lets go of the resistance and the connection. */
  async close() {
    this.closing = true;
    if (this.control && this.hasControl) await this.command([OP_STOP, 0x01]).catch(() => {});
    this.control = null;
    this.device?.removeEventListener("gattserverdisconnected", this.onDisconnect);
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
  }
}

/* ------------------------------ heart rate ----------------------------- */

/** Connects a chest strap (or a watch broadcasting heart rate). Returns a disconnect function. */
export async function connectHeartRate({ onHeartRate, onLost }) {
  const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [HEART_RATE] }] });
  let stopped = false;
  const open = async () => {
    const server = await device.gatt.connect();
    const c = await (await server.getPrimaryService(HEART_RATE)).getCharacteristic(HEART_RATE_MEASUREMENT);
    c.addEventListener("characteristicvaluechanged", (e) => onHeartRate(parseHeartRate(e.target.value)));
    await c.startNotifications();
  };
  device.addEventListener("gattserverdisconnected", async () => {
    for (let n = 0; n < 10 && !stopped; n += 1) {
      await new Promise((r) => setTimeout(r, 2000));
      if (stopped) return;
      try { await open(); return; } catch { /* next attempt */ }
    }
    if (!stopped) onLost();
  });
  await open();
  return {
    name: device.name || "Hartslagmeter",
    stop() { stopped = true; if (device.gatt.connected) device.gatt.disconnect(); },
  };
}
