"use strict";

/**
 * krachtHartslag.js — de hartslag die een horloge of band tijdens
 * krachttraining opnam, bij de training die je in de app logde.
 *
 * De opname komt via Strava binnen en het loggen gebeurt op de telefoon; welke
 * van de twee er het eerst is ligt niet vast. Daarom bewaren we de opname los
 * en wordt pas bij het lezen gekeken bij welke training hij hoort. Zo klopt het
 * ook nog als je daarna de datum van een training verbetert.
 */
const { db } = require("../db/db");

function momentVan(iso) {
  const uur = Number(String(iso || "").slice(11, 13));
  if (!String(iso || "").includes("T")) return null;
  return uur < 12 ? "ochtend" : uur < 18 ? "middag" : "avond";
}

/** Bewaart een krachtactiviteit van Strava, ook zonder hartslag: dan is hij in elk geval bekeken. */
function bewaarOpname(activity, profiel) {
  const start = activity.start_date_local || activity.start_date || "";
  const seconden = activity.elapsed_time || activity.moving_time;
  const verloop = (profiel || [])
    .filter((p) => p.gemHartslag !== null)
    .map((p) => ({ tMin: p.tMin, gemHartslag: p.gemHartslag }));
  db.prepare(
    `INSERT OR REPLACE INTO kracht_opnames
       (strava_activity_id, date, time_of_day, duration_min, avg_hr, max_hr, calories, verloop_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    activity.id,
    start.slice(0, 10),
    momentVan(start),
    seconden ? Math.round(seconden / 60) : null,
    activity.average_heartrate ? Math.round(activity.average_heartrate) : null,
    activity.max_heartrate ? Math.round(activity.max_heartrate) : null,
    activity.calories ? Math.round(activity.calories) : null,
    verloop.length ? JSON.stringify(verloop) : null
  );
}

const isBekeken = (id) => !!db.prepare("SELECT 1 FROM kracht_opnames WHERE strava_activity_id = ?").get(id);
const verwijderOpname = (id) => db.prepare("DELETE FROM kracht_opnames WHERE strava_activity_id = ?").run(id);

/**
 * Per training de opname die erbij hoort: Map van training-id naar hartslag.
 *
 * Meestal is er één van elk op een dag. Zijn er meer, dan gaat hetzelfde moment
 * voor en daarna de duur die het best past. Elke opname hoort bij één training.
 */
function hartslagPerTraining() {
  const opnames = db.prepare("SELECT * FROM kracht_opnames WHERE avg_hr IS NOT NULL").all();
  const uit = new Map();
  if (!opnames.length) return uit;

  const perDag = new Map();
  opnames.forEach((o) => perDag.set(o.date, [...(perDag.get(o.date) || []), o]));
  const trainingen = db.prepare("SELECT id, date, time_of_day, duration_min FROM workout_logs").all();

  const paren = trainingen.flatMap((t) =>
    (perDag.get(t.date) || []).map((o) => ({
      t, o,
      anderMoment: t.time_of_day && o.time_of_day && t.time_of_day !== o.time_of_day ? 1 : 0,
      // Zonder gelogde duur is de langste opname de training en niet de opwarming.
      verschil: t.duration_min ? Math.abs(t.duration_min - (o.duration_min || 0)) : -(o.duration_min || 0),
    }))
  );
  paren.sort((a, b) => a.anderMoment - b.anderMoment || a.verschil - b.verschil);

  const gebruikt = new Set();
  paren.forEach(({ t, o }) => {
    if (uit.has(t.id) || gebruikt.has(o.strava_activity_id)) return;
    gebruikt.add(o.strava_activity_id);
    uit.set(t.id, {
      gemiddeld: o.avg_hr,
      max: o.max_hr,
      duurMin: o.duration_min,
      calorieen: o.calories,
      verloop: o.verloop_json ? JSON.parse(o.verloop_json) : null,
    });
  });
  return uit;
}

module.exports = { bewaarOpname, isBekeken, verwijderOpname, hartslagPerTraining };
