"use strict";

/**
 * gevoel.js — voelde een rit zwaarder dan zo'n rit normaal voelt?
 *
 * Dezelfde rit die ineens zwaarder voelt is vaak het eerste teken van
 * vermoeidheid, eerder dan hartslag of vermogen. Vergeleken wordt alleen met
 * eigen ritten van dezelfde sport, ongeveer even zwaar en even lang.
 */
const { db } = require("../db/db");
const calc = require("./calculations");
const { ftpHistorie } = require("./vermogen");

const MIN_VERGELIJKBAAR = 3;
const DUIDELIJK = 1.5;

/** @returns {Map<string, {date, type, rpe, normaal, verschil, aantal}>} per rit met genoeg vergelijking */
function gevoelPerRit() {
  const p = db.prepare("SELECT * FROM profile WHERE id = 1").get() || {};
  const zones = p.max_hr ? calc.computeHrZones(p.max_hr, p.resting_hr) : null;
  const profiel = { ftp: p.ftp, ftpHistorie: ftpHistorie() };
  const ritten = db.prepare("SELECT * FROM cardio_logs WHERE rpe IS NOT NULL ORDER BY date, created_at").all()
    .map((r) => ({
      ...r,
      sport: calc.baseSportOf(r.type) || r.type,
      // Zonder rpe, anders vergelijk je het gevoel met zichzelf.
      intensiteit: calc.computeSessionTSS({ ...r, rpe: null }, calc.ftpOpDatum(profiel, r.date), zones, p.threshold_pace_sec_per_km)?.intensityFactor,
    }))
    .filter((r) => r.intensiteit && r.duration_min);

  const uit = new Map();
  ritten.forEach((r, i) => {
    const lijktErop = ritten.slice(0, i).filter((x) =>
      x.sport === r.sport &&
      Math.abs(x.intensiteit - r.intensiteit) <= 0.07 &&
      x.duration_min >= r.duration_min * 0.65 && x.duration_min <= r.duration_min * 1.5).slice(-8);
    if (lijktErop.length < MIN_VERGELIJKBAAR) return;
    const normaal = lijktErop.reduce((s, x) => s + x.rpe, 0) / lijktErop.length;
    uit.set(r.id, {
      date: r.date, type: r.type, rpe: r.rpe,
      normaal: Math.round(normaal * 10) / 10,
      verschil: Math.round((r.rpe - normaal) * 10) / 10,
      aantal: lijktErop.length,
    });
  });
  return uit;
}

module.exports = { gevoelPerRit, DUIDELIJK };
