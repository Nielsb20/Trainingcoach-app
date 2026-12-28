"use strict";

/**
 * planBelasting.js — hoeveel punten een training gaat kosten die nog moet komen.
 *
 * Zelfde punten als de belasting achteraf, maar uit het plan: blokken als die er
 * zijn, anders duur en soort. Een schatting, bedoeld om een week te kunnen
 * vergelijken met wat je gewend bent.
 */
const { flattenToSegments } = require("./workoutFile");

const STANDAARD_CARDIO_MIN = 60;
const STANDAARD_KRACHT = { duur: 45, rpe: 6 };

/** "1,5 uur", "2u30", "90 min" of "60-75 minuten" uit een omschrijving, in minuten. */
function duurUitTekst(tekst) {
  const t = String(tekst || "").toLowerCase().replace(/,/g, ".");
  const uurMin = /(\d{1,2})\s*(?:u|uur|:)\s*(\d{2})(?!\d)/.exec(t);
  if (uurMin) return Number(uurMin[1]) * 60 + Number(uurMin[2]);
  const uur = /(\d{1,2}(?:\.\d+)?)(?:\s*(?:-|tot)\s*(\d{1,2}(?:\.\d+)?))?\s*(?:uur|uren|u\b)/.exec(t);
  if (uur) return Math.round((uur[2] ? (Number(uur[1]) + Number(uur[2])) / 2 : Number(uur[1])) * 60);
  // De langste genoemde tijd is de training; kortere zijn blokken erin.
  const minuten = [...t.matchAll(/(\d{1,3})(?:\s*(?:-|tot)\s*(\d{1,3}))?\s*min/g)]
    .map((m) => (m[2] ? (Number(m[1]) + Number(m[2])) / 2 : Number(m[1])));
  const langste = Math.max(0, ...minuten);
  return langste >= 20 ? Math.round(langste) : null;
}

/** Gemiddelde intensiteit van een hele rit, als deel van FTP. */
function intensiteitUitTekst(tekst) {
  const t = String(tekst || "").toLowerCase().replace(/(geen|zonder)\s+(\S+\s+)?(interval|vo2|drempel|sprint)\S*/g, "");
  if (/wandel|herstel|losrijden|uitrijden|zone\s*1|\bz1\b/.test(t)) return 0.5;
  if (/vo2|interval|drempel|threshold|wedstrijd/.test(t)) return 0.82;
  if (/sweet\s?spot|tempo|zone\s*3|\bz3\b/.test(t)) return 0.78;
  return 0.66;
}

/**
 * @param {object} plan  geplande sessie zoals planned.js die teruggeeft
 * @param {{rpe, duur}} gebruikelijk  uit usualStrengthSession
 */
function geplandePunten(plan, gebruikelijk = {}) {
  const tekst = `${plan.type || ""} ${plan.description || ""}`;
  if (plan.discipline === "kracht") {
    const licht = /\blicht|deload|herstel/i.test(plan.description || "");
    const rpe = gebruikelijk.rpe || STANDAARD_KRACHT.rpe;
    return Math.round(((plan.durationMin || gebruikelijk.duur || STANDAARD_KRACHT.duur) / 60) * (licht ? Math.min(5, rpe) : rpe) * 10);
  }
  if (plan.structuur?.length) {
    return Math.round(flattenToSegments(plan.structuur).reduce((s, b) => {
      const deel = (b.vanPct + b.totPct) / 200;
      return s + (b.minuten / 60) * deel * deel * 100;
    }, 0));
  }
  const uren = (plan.durationMin || duurUitTekst(tekst) || STANDAARD_CARDIO_MIN) / 60;
  return Math.round(uren * intensiteitUitTekst(tekst) ** 2 * 100);
}

/**
 * Hoeveel punten er in een week bij kunnen zonder te snel op te bouwen.
 *
 * Uitgegaan wordt van je fitheid (gemiddelde per dag over zes weken) en van je
 * laatste vier weken, wat het hoogst is. Daar mag 30% bij, en minstens 100
 * punten: anders zou je na een rustige periode nooit meer op gang komen.
 *
 * Alleen je trainingen: een dag schilderen geeft geen ruimte voor meer training.
 */
function weekGrens(reeks) {
  if (!reeks?.length) return null;
  const actief = (d) => d.actief || 0;
  const laatste28 = reeks.slice(-28).reduce((s, d) => s + d.tss - actief(d), 0) / 4;
  const ctlActief = reeks.reduce((ctl, d) => ctl + (actief(d) - ctl) / 42, 0);
  const gewend = Math.round(Math.max(laatste28, (reeks.at(-1).ctl - ctlActief) * 7));
  return { gewend, maximaal: Math.round(gewend + Math.max(100, gewend * 0.3)) };
}

module.exports = { geplandePunten, duurUitTekst, intensiteitUitTekst, weekGrens };
