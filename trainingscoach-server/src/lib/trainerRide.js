"use strict";

/**
 * trainerRide.js — turns the per-second samples of an ERG ride into a cardio
 * session of the same shape a Strava import produces, so TSS, zones, the power
 * curve and the coach treat it like any other ride.
 */

const calc = require("./calculations");
const { buildProfile } = require("./strava");
const { ValidationError } = require("./validate");

const MIN_SECONDS = 60;
const MAX_SECONDS = 10 * 3600;

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const rounded = (n) => (n === null ? null : Math.round(n));
const highest = (values) => (values.length ? values.reduce((a, b) => Math.max(a, b)) : null);

/** A measurement, or null when it is missing or physically impossible. */
function reading(value, max) {
  return typeof value === "number" && value >= 0 && value <= max ? value : null;
}

/**
 * @param {object} input
 * @param {Array<[number, number|null, number|null, number|null]>} input.samples
 *        [second, watts, rpm, bpm], one per second of riding; pauses are not in it
 * @param {number} [input.totalSeconds] wall-clock duration including pauses
 */
function buildTrainerRide({ id, date, timeOfDay, name, samples, totalSeconds, startedAt } = {}) {
  if (!Array.isArray(samples)) throw new ValidationError("De rit bevat geen metingen.");
  if (samples.length > MAX_SECONDS) throw new ValidationError("Deze rit is langer dan tien uur; dat klopt niet.");

  const time = [];
  const watts = [];
  const cadence = [];
  const heartrate = [];
  for (const s of samples) {
    const t = Array.isArray(s) ? s[0] : null;
    if (!Number.isFinite(t) || t < 0 || t > MAX_SECONDS || (time.length && t <= time[time.length - 1])) {
      throw new ValidationError("De metingen van deze rit staan niet op volgorde.");
    }
    time.push(t);
    watts.push(reading(s[1], 3000));
    cadence.push(reading(s[2], 250));
    heartrate.push(reading(s[3], 250) || null);
  }
  const seconds = time.length ? time[time.length - 1] : 0;
  if (seconds < MIN_SECONDS) throw new ValidationError("Een rit van minder dan een minuut wordt niet opgeslagen.");

  const power = watts.filter((w) => w !== null);
  const pedalling = cadence.filter((c) => c > 0); // coasting would drag the average down
  const beats = heartrate.filter((h) => h !== null);
  const minutes = Math.round((seconds / 60) * 10) / 10;
  const avgPower = mean(power);

  return {
    id,
    date,
    timeOfDay: timeOfDay || null,
    started_at: Number.isFinite(startedAt) ? startedAt : null,
    type: "Fietsen",
    sub_type: "indoor",
    surface: "binnen",
    duration_min: minutes,
    total_duration_min: Math.max(minutes, Math.round((Number(totalSeconds) || 0) / 6) / 10),
    // No distance: in ERG mode the flywheel speed says which gear you were in,
    // not how far you would have ridden.
    distance_km: null,
    avg_hr: rounded(mean(beats)),
    max_hr: highest(beats),
    avg_power: rounded(avgPower),
    max_power: highest(power),
    weighted_avg_power: calc.computeNormalizedPower(time.map((t, i) => ({ tSec: t, power: watts[i] }))),
    avg_cadence: rounded(mean(pedalling)),
    max_cadence: highest(pedalling),
    // Body efficiency (~24%) and the kJ-to-kcal factor (4.18) cancel out, so
    // work in kJ is the customary estimate of kcal burned.
    calories: avgPower === null ? null : Math.round((avgPower * seconds) / 1000),
    notes: typeof name === "string" ? name.slice(0, 200) : "",
    profile: buildProfile(
      { time: { data: time }, watts: { data: watts }, cadence: { data: cadence }, heartrate: { data: heartrate } },
      minutes
    ),
    hr_histogram: beats.length ? calc.computeHistogram(time, heartrate, 1) : null,
    power_histogram: power.length ? calc.computeHistogram(time, watts, 5) : null,
    power_curve: power.length ? calc.computePowerCurve(time, watts) : null,
  };
}

module.exports = { buildTrainerRide };
