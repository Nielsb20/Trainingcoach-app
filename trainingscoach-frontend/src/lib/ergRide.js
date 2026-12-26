/**
 * ergRide.js — what the trainer should be doing, second by second.
 *
 * No Bluetooth and no React in here: time and measurements come in through
 * tick(), the target comes out of target(). That keeps an hour-long workout
 * testable in a millisecond.
 */

const RAMP_FACTOR = 0.75;         // FTP as a share of the best minute of a ramp test
const STILL_AFTER_MS = 4000;      // this long without pedalling pauses the ride
const RAMP_MS = 8000;             // getting back up to target after a stop
const REST_FACTOR = 0.5;          // resistance while paused, relative to target
const STALE_MS = 3000;            // a measurement older than this no longer counts
const MAX_STEP_MS = 10000;        // a longer gap means the device was asleep
const TEST_MIN_RPM = 50;          // slower than this during a test step means you are done
const TEST_GRACE_MS = 10000;
const FREE_PCT = 50;              // "vrij rijden", same as the exported file

const LABELS = {
  warmup: "Warm-up", duur: "Duurblok", herstel: "Herstel", cooldown: "Uitrijden", vrij: "Vrij rijden",
};

/** The coach's blocks as a flat list with durations in seconds and targets in watts. */
export function toSegments(blokken, ftp) {
  const watts = (pct) => Math.round((pct / 100) * ftp);
  const segments = [];
  (blokken || []).forEach((b) => {
    if (b.soort === "interval") {
      for (let n = 1; n <= b.herhalingen; n += 1) {
        segments.push({ label: `Interval ${n} van ${b.herhalingen}`, seconds: b.aanMinuten * 60, from: watts(b.aanPctFtp), to: watts(b.aanPctFtp), pct: b.aanPctFtp, text: b.tekst || null });
        segments.push({ label: "Herstel", seconds: b.uitMinuten * 60, from: watts(b.uitPctFtp), to: watts(b.uitPctFtp), pct: b.uitPctFtp, text: null });
      }
      return;
    }
    const pct = b.soort === "vrij" ? FREE_PCT : b.pctFtp;
    const end = b.soort === "vrij" ? FREE_PCT : b.pctFtpTot ?? b.pctFtp;
    segments.push({ label: b.label || LABELS[b.soort] || b.soort, ...(b.stap ? { stap: true } : {}), seconds: b.minuten * 60, from: watts(pct), to: watts(end), pct: Math.max(pct, end), text: b.tekst || null });
  });
  return segments;
}

export class ErgRide {
  /**
   * @param segments  from toSegments(), or null for a free ride at a fixed wattage
   * @param watts     the starting target of a free ride
   * @param test      a ramp test: ends its own steps once you can no longer hold the cadence
   * @param cooldownWatts what to hold once the plan is finished
   */
  constructor({ segments = null, watts = 100, cooldownWatts = 100, test = false }) {
    this.segments = segments;
    this.planSeconds = segments ? segments.reduce((sum, s) => sum + s.seconds, 0) : null;
    this.watts = watts;
    this.cooldownWatts = cooldownWatts;
    this.scale = 100;
    this.test = test;
    this.stepSeconds = 0;  // ridden inside the steps of a test
    this.slowSince = null;
    this.position = 0;     // seconds into the plan; skipping a block jumps ahead
    this.ridden = 0;       // seconds actually ridden
    this.samples = [];     // [second, watts, rpm, bpm]
    this.status = "klaar"; // klaar | wacht (until you pedal) | rijdt | pauze
    this.startedAt = null;
    this.lastTick = null;
    this.lastPedal = null;
    this.resumedAt = null;
    this.reading = {};
    this.readAt = { power: 0, cadence: 0, hr: 0 };
  }

  /** Stores a measurement. Trainers may spread the fields over several messages. */
  measure(data, now) {
    for (const key of ["power", "cadence", "hr"]) {
      if (data[key] === undefined || data[key] === null) continue;
      this.reading[key] = data[key];
      this.readAt[key] = now;
    }
  }

  current(key, now) {
    return now - this.readAt[key] <= STALE_MS ? this.reading[key] ?? null : null;
  }

  start(now) {
    if (this.startedAt === null) this.startedAt = now;
    this.status = "wacht";
    this.lastTick = now;
  }

  pause() {
    if (this.status !== "klaar") this.status = "pauze";
  }

  adjust(step) {
    if (this.segments) this.scale = Math.min(150, Math.max(50, this.scale + step));
    else this.watts = Math.min(1000, Math.max(30, this.watts + step));
  }

  /** The block you are in, how far, and what follows. Null once the plan is done. */
  block() {
    if (!this.segments) return null;
    let start = 0;
    for (let i = 0; i < this.segments.length; i += 1) {
      const s = this.segments[i];
      if (this.position < start + s.seconds) {
        return { ...s, index: i, start, remaining: start + s.seconds - this.position, next: this.segments[i + 1] || null };
      }
      start += s.seconds;
    }
    return null;
  }

  skipBlock() {
    const b = this.block();
    if (b) this.position = b.start + b.seconds;
  }

  /** Leaves the steps of a test for the cool-down behind them. */
  endTest() {
    if (!this.test || !this.block()?.stap) return;
    let start = 0;
    for (const s of this.segments) {
      if (start > this.position && !s.stap) break;
      start += s.seconds;
    }
    this.position = start;
  }

  /** Best minute and the FTP that follows from it, or null after fewer than three steps. */
  testResult() {
    if (!this.test || this.stepSeconds < 180) return null;
    const watts = this.samples.map((s) => s[1] ?? 0);
    let sum = 0;
    let best = 0;
    watts.forEach((w, i) => {
      sum += w - (i >= 60 ? watts[i - 60] : 0);
      if (i >= 59) best = Math.max(best, sum / 60);
    });
    return { minute: Math.round(best), ftp: Math.round(best * RAMP_FACTOR) };
  }

  get planDone() {
    return !!this.segments && this.position >= this.planSeconds;
  }

  /** The target the plan calls for right now, before any easing off. */
  plannedTarget() {
    if (!this.segments) return this.watts;
    const b = this.block();
    if (!b) return this.cooldownWatts;
    const progress = (this.position - b.start) / b.seconds;
    return Math.round((b.from + (b.to - b.from) * progress) * (this.scale / 100));
  }

  /**
   * What the trainer should hold. Not always the plan: in ERG mode a trainer
   * answers a stopped flywheel with ever more resistance, so restarting at full
   * target after a stop is like pushing off in the biggest gear.
   */
  target(now) {
    const full = this.plannedTarget();
    if (this.status !== "rijdt") return Math.round(full * REST_FACTOR);
    const ramp = this.resumedAt === null ? 1 : Math.min(1, (now - this.resumedAt) / RAMP_MS);
    return Math.round(full * (REST_FACTOR + (1 - REST_FACTOR) * ramp));
  }

  /** Advances the ride to `now`. Safe to call at any rate. */
  tick(now) {
    const step = this.lastTick === null ? 0 : now - this.lastTick;
    this.lastTick = now;
    if (this.status === "klaar" || this.status === "pauze") return;

    const pedalling = this.current("power", now) > 10 || this.current("cadence", now) > 0;
    if (pedalling) this.lastPedal = now;

    if (this.status === "wacht") {
      if (pedalling) { this.status = "rijdt"; this.resumedAt = now; }
      return;
    }
    if (this.test && this.block()?.stap) {
      // Only on a real measurement: a lost connection is not exhaustion.
      const rpm = this.current("cadence", now);
      if (rpm === null || rpm >= TEST_MIN_RPM) this.slowSince = null;
      else if (this.slowSince === null) this.slowSince = now;
      const stopped = rpm !== null && now - this.lastPedal >= STILL_AFTER_MS;
      if (stopped || (this.slowSince !== null && now - this.slowSince >= TEST_GRACE_MS)) this.endTest();
    }
    if (now - this.lastPedal >= STILL_AFTER_MS) {
      this.status = "wacht";
      return;
    }
    if (step <= 0 || step > MAX_STEP_MS) return;

    this.ridden += step / 1000;
    if (this.test && this.block()?.stap) this.stepSeconds += step / 1000;
    if (this.segments) this.position = Math.min(this.planSeconds, this.position + step / 1000);
    // One sample per ridden second, also when a throttled timer skipped a few.
    for (let t = this.samples.length; t <= Math.floor(this.ridden); t += 1) {
      this.samples.push([t, this.current("power", now), this.current("cadence", now), this.current("hr", now)]);
    }
  }
}

/**
 * Averages so far, by the same rules the server applies when the ride is saved:
 * coasting counts for power but not for cadence. Otherwise the number on screen
 * would change the moment you save.
 */
export function averages(samples) {
  const mean = (column, counts) => {
    let sum = 0;
    let n = 0;
    for (const s of samples) if (s[column] !== null && counts(s[column])) { sum += s[column]; n += 1; }
    return n ? Math.round(sum / n) : null;
  };
  return { power: mean(1, () => true), cadence: mean(2, (v) => v > 0), hr: mean(3, (v) => v > 0) };
}

/* ----------------------- wattage of a free ride ------------------------ */

const FREE_WATTS_KEY = "tc-vrij-vermogen";

/** Last time's wattage, or an easy one to begin with. */
export function rememberedWatts(ftp) {
  try {
    const w = Number(localStorage.getItem(FREE_WATTS_KEY));
    if (w >= 30 && w <= 1000) return w;
  } catch { /* storage blocked */ }
  return ftp ? Math.round((ftp * 0.6) / 5) * 5 : 120;
}
export function rememberWatts(watts) {
  try { localStorage.setItem(FREE_WATTS_KEY, String(watts)); } catch { /* storage blocked */ }
}

/* --------------------------- rescue copy ------------------------------- */

// The ride lives in this tab until it is saved. A crash, an empty battery or an
// accidental swipe would take it along, so a copy is kept in local storage.
const STORAGE_KEY = "tc-trainerrit";

export function storeRide(payload) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(payload)); } catch { /* storage full or blocked */ }
}
export function clearStoredRide() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* idem */ }
}
export function storedRide() {
  try {
    const ride = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return ride && Array.isArray(ride.samples) && ride.samples.length > 60 ? ride : null;
  } catch {
    return null;
  }
}
