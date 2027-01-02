"use strict";

/**
 * vorm.js — haalt op wat computeForm nodig heeft, zodat coach, signalen en
 * beoordelingen met hetzelfde getal werken als de startpagina.
 */
const { db } = require("../db/db");
const calc = require("./calculations");
const { actiefVoorVorm } = require("./dagactiviteit");
const { ftpHistorie } = require("./vermogen");
const { metWandelhartslag } = require("./wandelHartslag");

/**
 * Je vorm op `vandaag`. Met `voorTraining` tellen de trainingen van die dag zelf
 * niet mee, en wat je er verder deed ook niet: dan is het de vorm waarmee je eraan begon.
 */
function vormOp(vandaag = calc.todayStr(), { voorTraining = false } = {}) {
  const profiel = db.prepare("SELECT * FROM profile WHERE id = 1").get() || {};
  const tot = voorTraining ? "<" : "<=";
  return calc.computeForm({
    cardioLogs: metWandelhartslag(db.prepare(`SELECT * FROM cardio_logs WHERE date ${tot} ?`).all(vandaag)),
    workoutLogs: db.prepare(`SELECT date, rpe, duration_min FROM workout_logs WHERE date ${tot} ?`).all(vandaag),
    wellnessLogs: db.prepare("SELECT * FROM wellness_logs WHERE date <= ? ORDER BY date DESC LIMIT 40").all(vandaag),
    profiel: {
      ftp: profiel.ftp, ftpHistorie: ftpHistorie(), maxHr: profiel.max_hr, restingHr: profiel.resting_hr,
      thresholdPaceSecPerKm: profiel.threshold_pace_sec_per_km,
    },
    dagActief: actiefVoorVorm().filter((d) => (voorTraining ? d.datum < vandaag : d.datum <= vandaag)),
    vandaag,
  });
}

module.exports = { vormOp };
