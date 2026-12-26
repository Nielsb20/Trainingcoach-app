"use strict";

/**
 * krachtHartslag.js — de hartslag van een band of horloge bij krachttraining.
 *
 * Hij komt langs drie wegen: een activiteit die je in Garmin aanzette, wat
 * Garmin de hele dag bijhoudt (zie verwerkDagreeks), of rechtstreeks van de band
 * over bluetooth. Neem je op met hetzelfde apparaat waarop je logt, dan hoort de
 * opname meteen bij die training. Een Garmin-activiteit of een laptop naast het
 * rek weet niet wat je op je telefoon logt; dan wordt bij het lezen gekeken
 * welke training op dat tijdstip was.
 */
const { db } = require("../db/db");
const { buildProfile } = require("./strava");

// Een paar tellen verbinding is geen training.
const MINIMAAL_SECONDEN = 60;

function fout(tekst) {
  return Object.assign(new Error(tekst), { status: 400 });
}

/** @param metingen [[seconden vanaf het begin, bpm], ...] */
function bewaarOpname({ id, date, timeOfDay, startedAt, workoutLogId, metingen }) {
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw fout("De opname heeft geen geldige datum.");
  const schoon = (Array.isArray(metingen) ? metingen : [])
    .filter((m) => Array.isArray(m) && Number.isFinite(m[0]) && m[0] >= 0 && m[1] >= 30 && m[1] <= 230)
    .sort((a, b) => a[0] - b[0]);
  const duur = schoon.length ? schoon.at(-1)[0] - schoon[0][0] : 0;
  if (duur < MINIMAAL_SECONDEN) throw fout("De opname is korter dan een minuut.");

  const begin = schoon[0][0];
  const hr = schoon.map((m) => m[1]);
  const verloop = buildProfile({ time: { data: schoon.map((m) => m[0] - begin) }, heartrate: { data: hr } })
    .filter((p) => p.gemHartslag !== null)
    .map((p) => ({ tMin: p.tMin, gemHartslag: p.gemHartslag }));
  // Een echte opname gaat voor de grove dagreeks. Hoort de dagreeks bij een
  // andere training van die dag, dan zet de volgende ophaalbeurt hem terug.
  if (!workoutLogId) db.prepare("DELETE FROM kracht_opnames WHERE date = ? AND id LIKE 'garmin-dag-%'").run(date);
  db.prepare(
    `INSERT OR REPLACE INTO kracht_opnames
       (id, workout_log_id, date, time_of_day, started_at, duration_min, avg_hr, max_hr, verloop_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    String(id), workoutLogId || null, date, timeOfDay || null,
    Number.isFinite(startedAt) ? startedAt : null, Math.round(duur / 60),
    Math.round(hr.reduce((a, b) => a + b, 0) / hr.length), Math.round(Math.max(...hr)), JSON.stringify(verloop)
  );
}

const MINIMAAL_METINGEN = 5;

/**
 * De hartslag die Garmin de hele dag bijhoudt, verdeeld over de trainingen
 * waarvan de klok liep. Dit vraagt niets van de sporter: geen koppeling, geen
 * knop op de band. Wel grover, met één meting per twee minuten, dus een
 * Garmin-activiteit of een opname over bluetooth gaat voor.
 *
 * Nog eens draaien mag. De band levert soms pas later de rest van de training,
 * en dan wordt de opname aangevuld.
 *
 * @param metingen [[tijdstip in ms, bpm], ...]
 * @returns het aantal trainingen met een hartslag uit deze reeks
 */
function verwerkDagreeks(metingen) {
  const reeks = (Array.isArray(metingen) ? metingen : [])
    .filter((m) => Array.isArray(m) && Number.isFinite(m[0]) && m[1] >= 30 && m[1] <= 230)
    .sort((a, b) => a[0] - b[0]);
  if (!reeks.length) return 0;

  const trainingen = db.prepare(
    `SELECT w.* FROM workout_logs w WHERE w.duration_min > 0 AND w.started_at BETWEEN ? AND ?`
  ).all(reeks[0][0] - 86400000, reeks.at(-1)[0]);
  const heeft = hartslagPerTraining();
  let aantal = 0;
  for (const t of trainingen) {
    const id = `garmin-dag-${t.id}`;
    if (heeft.has(t.id) && heeft.get(t.id).id !== id) continue;
    const binnen = reeks.filter((m) => m[0] >= t.started_at && m[0] <= t.started_at + t.duration_min * 60000);
    if (binnen.length < MINIMAAL_METINGEN) continue;
    bewaarOpname({
      id, date: t.date, timeOfDay: t.time_of_day, startedAt: binnen[0][0], workoutLogId: t.id,
      metingen: binnen.map((m) => [Math.round((m[0] - t.started_at) / 1000), m[1]]),
    });
    aantal++;
  }
  return aantal;
}

/** Hoeveel minuten een training en een opname tegelijk liepen; negatief is ernaast. */
function overlapMin(t, o) {
  const eind = (x) => x.started_at + (x.duration_min || 0) * 60000;
  return (Math.min(eind(t), eind(o)) - Math.max(t.started_at, o.started_at)) / 60000;
}

/**
 * Per training de opname die erbij hoort: Map van training-id naar hartslag.
 *
 * Een vaste koppeling gaat voor. Is van beide het tijdstip bekend, dan moeten ze
 * elkaar overlappen. Anders geldt: hetzelfde moment van de dag, en daarna de
 * duur die het best past. Elke opname hoort bij één training.
 */
function hartslagPerTraining() {
  const uit = new Map();
  const opnames = db.prepare("SELECT * FROM kracht_opnames").all();
  if (!opnames.length) return uit;

  const los = new Map();
  opnames.filter((o) => !o.workout_log_id).forEach((o) => los.set(o.date, [...(los.get(o.date) || []), o]));
  const trainingen = db.prepare("SELECT id, date, time_of_day, started_at, duration_min FROM workout_logs").all();

  const paren = trainingen.flatMap((t) => [
    ...opnames.filter((o) => o.workout_log_id === t.id).map((o) => ({ t, o, rang: -2, verschil: 0 })),
    ...(los.get(t.date) || []).flatMap((o) => (t.started_at && o.started_at && t.duration_min
      ? (overlapMin(t, o) > 0 ? [{ t, o, rang: -1, verschil: -overlapMin(t, o) }] : [])
      : [{
        t, o,
        rang: t.time_of_day && o.time_of_day && t.time_of_day !== o.time_of_day ? 1 : 0,
        // Zonder gelogde duur is de langste opname de training en niet een losse poging.
        verschil: t.duration_min ? Math.abs(t.duration_min - o.duration_min) : -o.duration_min,
      }])),
  ]);
  paren.sort((a, b) => a.rang - b.rang || a.verschil - b.verschil);

  const gebruikt = new Set();
  paren.forEach(({ t, o }) => {
    if (uit.has(t.id) || gebruikt.has(o.id)) return;
    gebruikt.add(o.id);
    uit.set(t.id, { id: o.id, startedAt: o.started_at, gemiddeld: o.avg_hr, max: o.max_hr, duurMin: o.duration_min, verloop: JSON.parse(o.verloop_json) });
  });
  return uit;
}

module.exports = { bewaarOpname, hartslagPerTraining, verwerkDagreeks };
