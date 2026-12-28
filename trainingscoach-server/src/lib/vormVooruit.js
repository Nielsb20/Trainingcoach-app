"use strict";

/**
 * vormVooruit.js — je vorm op dagen die nog moeten komen, uit je planning.
 *
 * Dezelfde rekensom als de vorm van vandaag, met geschatte punten voor wat er
 * gepland staat. Alleen het deel uit training: hoe je slaapt is niet te
 * voorspellen. Per dag is het de vorm waarmee je die dag begint.
 */
const { db } = require("../db/db");
const calc = require("./calculations");
const { vormOp } = require("./vorm");
const { geplandePunten, weekGrens } = require("./planBelasting");
const { huidigBlokplan } = require("./blokplan");
const { inPauze } = require("./pauze");

const MIN_DAGEN = 14;
const MAX_DAGEN = 84;

function plusDagen(datum, n) {
  const d = new Date(datum + "T12:00:00");
  d.setDate(d.getDate() + n);
  return calc.toDateStr(d);
}
const rond = (n) => Math.round(n * 10) / 10;

function vormVooruit(vandaag = calc.todayStr()) {
  const vorm = vormOp(vandaag);
  if (!vorm) return null;
  // Pas hier geladen: planned.js gebruikt op zijn beurt dit bestand.
  const { getUpcomingPlan } = require("../routes/planned");

  const evenementen = db.prepare("SELECT name, date, type, target FROM events WHERE date >= ? AND date <= ? ORDER BY date")
    .all(vandaag, plusDagen(vandaag, MAX_DAGEN));
  const eerste = evenementen[0];
  const horizon = Math.max(MIN_DAGEN, eerste ? calc.daysUntil(eerste.date) : 0);
  const eind = plusDagen(vandaag, horizon);

  const gebruikelijk = calc.usualStrengthSession(db.prepare("SELECT rpe, duration_min FROM workout_logs").all());
  const plannen = getUpcomingPlan(horizon);
  // Waar nog niets concreets staat telt de schets van het blokplan, net als in de planning.
  const schetsen = (huidigBlokplan(db, vandaag)?.weken || []).flatMap((w) => w.dagen || [])
    .filter((d) => d.datum > vandaag && d.datum <= eind && !inPauze(d.datum))
    .filter((d) => !plannen.some((p) => p.date === d.datum && p.discipline === d.discipline))
    .map((d) => ({ date: d.datum, discipline: d.discipline, type: d.titel, description: d.kort || "", schets: true }));
  const sessies = [...plannen, ...schetsen].map((s) => ({ ...s, punten: geplandePunten(s, gebruikelijk) }));

  // Je bent ook volgende week weleens in de weer. De middelste dag, zodat één dag schilderen niet elke dag terugkomt.
  const actief = vorm.reeks.slice(-28).map((d) => d.actief).sort((a, b) => a - b);
  const gewoonActief = actief[Math.floor(actief.length / 2)];

  let { ctl, atl } = vorm;
  const dagen = [];
  for (let i = 0; i <= horizon; i += 1) {
    const date = plusDagen(vandaag, i);
    const evenement = evenementen.find((e) => e.date === date) || null;
    const vanDag = sessies.filter((s) => s.date === date);
    // Wat het evenement zelf kost weten we niet. Staat er geen rit bij, dan een ruwe schatting.
    const punten = vanDag.reduce((s, x) => s + x.punten, 0) +
      (evenement && !vanDag.some((s) => s.discipline !== "kracht")
        ? geplandePunten({ type: "wedstrijd", description: evenement.target || "" }) : 0);
    dagen.push({
      date, vorm: rond(ctl - atl), ctl: rond(ctl), punten,
      schets: vanDag.length > 0 && vanDag.every((s) => s.schets),
      evenement: evenement?.name ?? null,
    });
    // Vandaag zit wat je al deed er al in; daar komt alleen bij wat nog open staat.
    const erbij = punten + (i ? gewoonActief : 0);
    ctl += (erbij - (i ? ctl : 0)) / 42;
    atl += (erbij - (i ? atl : 0)) / 7;
  }

  const grens = weekGrens(vorm.reeks);
  let drukste = null;
  for (let i = 0; i + 6 < dagen.length; i += 1) {
    const week = dagen.slice(i, i + 7);
    const totaal = week.filter((d) => !d.evenement).reduce((s, d) => s + d.punten, 0);
    if (!drukste || totaal > drukste.totaal) drukste = { van: week[0].date, tot: week[6].date, totaal };
  }

  const gevuldTot = sessies.length ? sessies.map((s) => s.date).sort().at(-1) : null;
  return {
    dagen,
    gevuldTot,
    evenement: eerste
      ? {
          naam: eerste.name, date: eerste.date, vorm: dagen.find((d) => d.date === eerste.date).vorm,
          // Zonder planning tot kort ervoor rekent de som met rust, en dat is te mooi.
          zeker: !!gevuldTot && gevuldTot >= plusDagen(eerste.date, -7),
        }
      : null,
    teVeel: grens && drukste && drukste.totaal > grens.maximaal ? { ...drukste, gewend: grens.gewend } : null,
  };
}

module.exports = { vormVooruit, plusDagen };
