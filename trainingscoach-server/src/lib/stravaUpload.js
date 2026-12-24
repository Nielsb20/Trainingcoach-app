"use strict";

/**
 * stravaUpload.js — sends a ride from the smart trainer to Strava.
 *
 * Strava takes files, not measurements, so the ride is written as TCX: the
 * simplest format it accepts that has room for power, cadence and heart rate.
 */

const { gzipSync } = require("node:zlib");
const { db } = require("../db/db");
const strava = require("./strava");

const UPLOADS_URL = "https://www.strava.com/api/v3/uploads";
const POLL_MS = 1500; // Strava asks for no more than one request per second
const MAX_POLLS = 15;

/* --------------------------------- file -------------------------------- */

/**
 * @param {Array<[number, number|null, number|null, number|null]>} samples
 *        [second, watts, rpm, bpm], already validated by buildTrainerRide
 * @param {number} startedAt start of the ride, epoch milliseconds
 */
function buildTcx({ samples, startedAt, calories }) {
  const iso = (second) => new Date(startedAt + second * 1000).toISOString();
  const valid = (v, max) => typeof v === "number" && v >= 0 && v <= max;
  const points = samples.map(([t, watts, rpm, bpm]) =>
    // The order of the elements is fixed by the TCX schema.
    `<Trackpoint><Time>${iso(t)}</Time>` +
    (valid(bpm, 250) && bpm > 0 ? `<HeartRateBpm><Value>${Math.round(bpm)}</Value></HeartRateBpm>` : "") +
    (valid(rpm, 250) ? `<Cadence>${Math.round(rpm)}</Cadence>` : "") +
    (valid(watts, 3000) ? `<Extensions><ns3:TPX><ns3:Watts>${Math.round(watts)}</ns3:Watts></ns3:TPX></Extensions>` : "") +
    "</Trackpoint>");
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"' +
    ' xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">' +
    `<Activities><Activity Sport="Biking"><Id>${iso(0)}</Id><Lap StartTime="${iso(0)}">` +
    `<TotalTimeSeconds>${samples[samples.length - 1][0]}</TotalTimeSeconds>` +
    // Zero on purpose: in ERG mode there is no honest distance.
    `<DistanceMeters>0</DistanceMeters><Calories>${calories || 0}</Calories>` +
    "<Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>" +
    `<Track>${points.join("")}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`
  );
}

/** Keeps the file with the ride. Without a start time there is nothing to send. */
function keepForUpload(cardioLogId, { samples, startedAt, calories }) {
  if (!Number.isFinite(startedAt) || startedAt <= 0 || startedAt > Date.now() + 86400000) return;
  db.prepare("INSERT OR IGNORE INTO strava_uploads (cardio_log_id, tcx_gz) VALUES (?, ?)")
    .run(cardioLogId, gzipSync(buildTcx({ samples, startedAt, calories })));
}

/* -------------------------------- upload ------------------------------- */

async function call(url, options = {}) {
  const token = await strava.getValidAccessToken();
  const res = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) throw new Error("Strava's limiet is bereikt. Probeer het over een kwartier opnieuw.");
  if (res.status === 401) throw new Error("Strava weigert de upload. Verbind Strava opnieuw en laat het vinkje voor uploaden aan staan.");
  // A rejected file carries its reason in `error`; the caller reads that.
  if (!res.ok && !data.error) throw new Error(data.message || `Strava gaf status ${res.status}`);
  return data;
}

const running = new Map();

/**
 * Uploads one ride and waits until Strava has processed it.
 *
 * Safe to call again after any failure: once Strava has accepted the file we
 * only ask how it is doing, and a file it already had is recognised as such.
 *
 * @returns {Promise<{activityId: number|null}>} null: Strava is still busy
 */
function uploadRide(cardioLogId, options) {
  // Two clicks are one upload.
  if (!running.has(cardioLogId)) {
    running.set(cardioLogId, upload(cardioLogId, options).finally(() => running.delete(cardioLogId)));
  }
  return running.get(cardioLogId);
}

async function upload(cardioLogId, { pollMs = POLL_MS } = {}) {
  const ride = db
    .prepare("SELECT u.*, c.notes FROM strava_uploads u JOIN cardio_logs c ON c.id = u.cardio_log_id WHERE u.cardio_log_id = ?")
    .get(cardioLogId);
  if (!ride) throw new Error("Van deze rit zijn geen metingen per seconde bewaard, dus hij kan niet naar Strava.");
  if (ride.activity_id) return { activityId: ride.activity_id };

  const set = (fields) => {
    const names = Object.keys(fields);
    db.prepare(`UPDATE strava_uploads SET ${names.map((n) => `${n} = ?`).join(", ")} WHERE cardio_log_id = ?`)
      .run(...Object.values(fields), cardioLogId);
  };

  try {
    let uploadId = ride.upload_id;
    let answer = null;
    if (!uploadId) {
      const form = new FormData();
      form.set("file", new Blob([ride.tcx_gz]), `${cardioLogId}.tcx.gz`);
      form.set("data_type", "tcx.gz");
      form.set("external_id", cardioLogId);
      form.set("name", ride.notes || "Indoor training");
      form.set("sport_type", "Ride");
      form.set("trainer", "1");
      answer = await call(UPLOADS_URL, { method: "POST", body: form });
      uploadId = answer.id_str || (answer.id ? String(answer.id) : null);
      set({ upload_id: uploadId });
    }

    for (let i = 0; i <= MAX_POLLS; i += 1) {
      if (answer) {
        // "duplicate of activity 123", sometimes wrapped in a link: the ride is there.
        const duplicate = /duplicate/i.test(answer.error || "") && /activit(?:y|ies)[/ ]+(\d+)/i.exec(answer.error);
        const activityId = answer.activity_id || (duplicate && Number(duplicate[1]));
        if (activityId) {
          set({ activity_id: activityId, tcx_gz: null, error: null });
          // The sync must not bring our own ride back as a second one.
          strava.markImported(activityId, cardioLogId);
          return { activityId };
        }
        if (answer.error) {
          set({ upload_id: null }); // rejected, so a next attempt has to send the file again
          throw new Error(`Strava weigert de rit: ${String(answer.error).replace(/<[^>]*>/g, "")}`);
        }
        if (!uploadId) throw new Error("Strava gaf geen bruikbaar antwoord.");
        if (i === MAX_POLLS) break;
        await new Promise((r) => setTimeout(r, pollMs));
      }
      answer = await call(`${UPLOADS_URL}/${uploadId}`);
    }
    set({ error: null });
    return { activityId: null };
  } catch (err) {
    set({ error: err.message });
    throw err;
  }
}

/** Rides of the last two weeks that are not on Strava yet. */
function pendingUploads() {
  return db
    .prepare(
      `SELECT c.id, c.date, c.notes AS naam, c.duration_min AS minuten, u.error AS fout
       FROM strava_uploads u JOIN cardio_logs c ON c.id = u.cardio_log_id
       WHERE u.activity_id IS NULL AND c.date >= date('now', '-14 days')
       ORDER BY c.date DESC, c.created_at DESC`
    )
    .all();
}

module.exports = { buildTcx, keepForUpload, uploadRide, pendingUploads };
