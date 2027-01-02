"use strict";

/**
 * wandelHartslag.js — een geschatte hartslag voor wandelingen waar geen hartslag bij zit.
 *
 * Zonder hartslag telde een wandeling als uren x RPE x 10, en dat is voor
 * wandelen te zwaar. Garmin houdt de hele dag je hartslag bij; dekt die meting
 * de wandeling, dan telt die. Anders telt de mediaan van je eigen wandelingen.
 *
 * De schatting wordt bij het lezen berekend en nooit als meting bewaard. Ze staat
 * in `hr_schatting`, naast een leeg `avg_hr`; zie computeSessionTSS.
 */
const { db } = require("../db/db");
const calc = require("./calculations");

const MINUUT = 60000;
// Garmin meet elke twee minuten.
const MEETAFSTAND_MIN = 2;
// Lage metingen worden niet bewaard (zie bewaarDaghartslag). Ontbreekt er veel,
// dan is het gemiddelde van de rest te hoog.
const MINIMAAL_DEEL = 0.8;
const MINIMAAL_METINGEN = 5;
const MINIMAAL_WANDELINGEN = 3;

/** De gemiddelde hartslag tijdens de wandeling, of null als de dagmeting die niet goed dekt. */
function uitDagmeting(log) {
  const begin = db.prepare("SELECT started_at FROM cardio_logs WHERE id = ?").get(log.id)?.started_at;
  const minuten = Math.max(log.duration_min || 0, log.total_duration_min || 0);
  if (!begin || !minuten) return null;
  const dag = db.prepare("SELECT begin_at, metingen_json FROM dag_hartslag WHERE date = ?").get(log.date);
  if (!dag) return null;
  const bpm = JSON.parse(dag.metingen_json)
    .filter(([min]) => dag.begin_at + min * MINUUT >= begin && dag.begin_at + min * MINUUT <= begin + minuten * MINUUT)
    .map((m) => m[1]);
  if (bpm.length < MINIMAAL_METINGEN || bpm.length * MEETAFSTAND_MIN < minuten * MINIMAAL_DEEL) return null;
  return Math.round(bpm.reduce((a, b) => a + b, 0) / bpm.length);
}

/** De mediaan van je eigen wandelingen met hartslag, pas vanaf drie. */
function eigenMediaan() {
  const reeks = db.prepare("SELECT avg_hr FROM cardio_logs WHERE type = 'Wandelen' AND avg_hr > 0").all().map((r) => r.avg_hr);
  return reeks.length >= MINIMAAL_WANDELINGEN ? Math.round(calc.eigenNormaal(reeks).normaal) : null;
}

/**
 * Dezelfde trainingen, met `hr_schatting` {bpm, bron} bij wandelingen zonder
 * hartslag. Is er niets om op te schatten, dan blijft de wandeling zoals hij was.
 */
function metWandelhartslag(logs) {
  let mediaan;
  return logs.map((log) => {
    if (log.type !== "Wandelen" || log.avg_hr) return log;
    const gemeten = uitDagmeting(log);
    if (gemeten) return { ...log, hr_schatting: { bpm: gemeten, bron: "dagmeting" } };
    if (mediaan === undefined) mediaan = eigenMediaan();
    return mediaan ? { ...log, hr_schatting: { bpm: mediaan, bron: "eigen mediaan" } } : log;
  });
}

module.exports = { metWandelhartslag };
