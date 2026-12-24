/**
 * zwiftClick.js — the buttons that come with the Zwift Cog, as a remote control.
 *
 * Zwift publishes no documentation. What is here follows what others found on
 * real controllers, and has two generations to deal with:
 *
 *  - Click: one unit with + and -.
 *  - Click V2: two pods. The left one only talks after Zwift has unlocked it,
 *    again every day. The right one (+, A, B, Y, Z) needs no unlocking, so that
 *    is the one we use, with B standing in for "-".
 */

const SERVICE = 0xfc82;
const SERVICE_OLD = "00000001-19ca-4651-86e5-fa29dcdd09d1";
const EVENTS = "00000002-19ca-4651-86e5-fa29dcdd09d1";
const COMMANDS = "00000003-19ca-4651-86e5-fa29dcdd09d1";
const REPLIES = "00000004-19ca-4651-86e5-fa29dcdd09d1";

const RIDE_ON = [0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e]; // "RideOn", in plain ASCII
const RESTART = [0x18];
const MSG_CLICK = 0x37;
const MSG_PODS = 0x23;
const MSG_LOCKED = 0xff;

const RETRY_MS = 1000;
// The right pod falls asleep about a minute after its last press, and would
// then swallow the next one. Restarting it just before that keeps it awake, at
// the price of a second or two without buttons.
const RESTART_AFTER_MS = 50000;

// A button is pressed while its bit is 0. The published bit tables disagree on
// the shifter, but the right pod has only one shift button, so any of the three
// right-hand shifter bits means "+".
const POD_BUTTONS = { plus: 0x7000, a: 0x10, b: 0x20, y: 0x40 };

/** Reads the varint fields of a small protobuf message, ignoring nested ones. */
function varintFields(view, start) {
  const fields = {};
  let i = start;
  const varint = () => {
    let value = 0;
    let factor = 1;
    while (i < view.byteLength) {
      const byte = view.getUint8(i);
      i += 1;
      value += (byte & 0x7f) * factor;
      factor *= 128;
      if (!(byte & 0x80)) break;
    }
    return value;
  };
  while (i < view.byteLength) {
    const tag = varint();
    if ((tag & 7) === 0) fields[tag >> 3] = varint();
    else if ((tag & 7) === 2) i += varint();
    else break;
  }
  return fields;
}

/** Which buttons are down in this message, or null if it is about something else. */
export function parseButtons(view) {
  if (!view.byteLength) return null;
  const type = view.getUint8(0);
  if (type === MSG_CLICK) {
    const f = varintFields(view, 1);
    return [f[1] === 0 && "plus", f[2] === 0 && "min"].filter(Boolean);
  }
  if (type === MSG_PODS) {
    const map = varintFields(view, 1)[1];
    if (map === undefined) return [];
    return Object.keys(POD_BUTTONS).filter((name) => (~map & POD_BUTTONS[name]) !== 0);
  }
  return null;
}

/**
 * Connects the buttons. Must be called from a click.
 *
 * @param onPress  called once per press with "plus" | "min" | "a" | "b" | "y"
 * @param onLocked called when this turns out to be the locked left pod
 */
export async function connectClick({ onPress, onLocked }) {
  const device = await navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: "Zwift Click" }],
    optionalServices: [SERVICE, SERVICE_OLD],
  });
  let stopped = false;
  let commands = null;
  let isPod = false;
  let down = [];
  let lastActive = Date.now();

  const onEvent = (e) => {
    const now = parseButtons(e.target.value);
    if (!now) return;
    if (e.target.value.getUint8(0) === MSG_PODS) isPod = true;
    lastActive = Date.now();
    const pressed = now.filter((b) => !down.includes(b)); // held down is one press
    down = now;
    pressed.forEach(onPress);
  };
  const onReply = (e) => {
    const v = e.target.value;
    if (v.byteLength && v.getUint8(0) === MSG_LOCKED && !stopped) { stop(); onLocked(); }
    // The V2 pods answer "RideOn" followed by 2, the first Click by 1.
    if (v.byteLength > 6 && v.getUint8(0) === RIDE_ON[0] && v.getUint8(6) === 2) isPod = true;
  };

  async function open() {
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE).catch(() => server.getPrimaryService(SERVICE_OLD));
    const events = await service.getCharacteristic(EVENTS);
    const replies = await service.getCharacteristic(REPLIES);
    const control = await service.getCharacteristic(COMMANDS);
    events.addEventListener("characteristicvaluechanged", onEvent);
    replies.addEventListener("characteristicvaluechanged", onReply);
    await events.startNotifications();
    await replies.startNotifications();
    await control.writeValueWithoutResponse(new Uint8Array(RIDE_ON));
    down = [];
    lastActive = Date.now();
    commands = control;
  }

  let reopening = false;
  const onDrop = async () => {
    commands = null;
    if (reopening) return;
    reopening = true;
    // No limit: asleep in a bag or restarting looks the same from here, and
    // pressing a button is what brings it back.
    while (!stopped) {
      await new Promise((r) => setTimeout(r, RETRY_MS));
      if (stopped) break;
      try { await open(); break; } catch { /* next attempt */ }
    }
    reopening = false;
    if (stopped && device.gatt.connected) device.gatt.disconnect();
  };

  const awake = setInterval(() => {
    if (!commands || !isPod || Date.now() - lastActive < RESTART_AFTER_MS) return;
    lastActive = Date.now();
    commands.writeValueWithoutResponse(new Uint8Array(RESTART)).catch(() => {});
  }, 1000);

  function stop() {
    stopped = true;
    clearInterval(awake);
    device.removeEventListener("gattserverdisconnected", onDrop);
    if (device.gatt.connected) device.gatt.disconnect();
  }

  try {
    await open();
  } catch (err) {
    stop();
    throw err;
  }
  if (!stopped) device.addEventListener("gattserverdisconnected", onDrop);
  // The locked pod can say so before we get here.
  return { stop, get stopped() { return stopped; } };
}
