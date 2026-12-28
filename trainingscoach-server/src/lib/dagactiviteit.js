"use strict";

/**
 * dagactiviteit.js — hoeveel je bewoog buiten je trainingen om: klussen, tuinieren,
 * een dag op de been.
 *
 * Garmin houdt de hele dag je hartslag bij. Bewaard wordt alleen de grove reeks;
 * de periodes worden bij het lezen berekend. Een rit die pas later binnenkomt
 * valt er dan alsnog uit, en een andere rusthartslag werkt door in alle dagen.
 *
 * Dit telt nog niet mee in je vorm. Er is geen geschiedenis van, en dan zou je
 * vermoeidheid (7 dagen) wekenlang harder stijgen dan je fitheid (42 dagen).
 */
const { db } = require("../db/db");
const calc = require("./calculations");
const { hartslagPerTraining } = require("./krachtHartslag");

const MINUUT = 60000;
// Lager dan dit is bij niemand inspanning, en het scheelt het grootste deel van de opslag.
const BEWAAR_VANAF = 75;
// Hoever je boven rust moet zitten, als deel van de afstand tot je drempel.
const GRENS = 0.4;
const MINIMAAL_MIN = 10;
// Garmin meet elke twee minuten; één of twee lagere metingen breken een periode niet af.
const GAT_MIN = 6;
const MEETAFSTAND_MIN = 2;
// Je hartslag loopt al op voor je start klikt, en zakt pas na afloop.
const VOORAF_MIN = 5;
const NALOOP_MIN = 10;

/** @param metingen [[tijdstip in ms, bpm], ...]; nog eens sturen vult aan */
function bewaarDaghartslag(metingen) {
  const perDag = new Map();
  for (const m of Array.isArray(metingen) ? metingen : []) {
    if (!Array.isArray(m) || !Number.isFinite(m[0]) || !(m[1] >= 30 && m[1] <= 230)) continue;
    const datum = calc.toDateStr(new Date(m[0]));
    if (!perDag.has(datum)) perDag.set(datum, []);
    perDag.get(datum).push(m);
  }
  const lees = db.prepare("SELECT * FROM dag_hartslag WHERE date = ?");
  const schrijf = db.prepare("INSERT OR REPLACE INTO dag_hartslag (date, begin_at, aantal, metingen_json) VALUES (?, ?, ?, ?)");
  db.transaction(() => {
    for (const [datum, nieuw] of perDag) {
      const begin = new Date(`${datum}T00:00:00`).getTime();
      const oud = lees.get(datum);
      const samen = new Map(oud ? JSON.parse(oud.metingen_json).map(([min, bpm]) => [min + Math.round((oud.begin_at - begin) / MINUUT), bpm]) : []);
      nieuw.filter((m) => m[1] >= BEWAAR_VANAF).forEach(([ms, bpm]) => samen.set(Math.round((ms - begin) / MINUUT), Math.round(bpm)));
      schrijf.run(datum, begin, Math.max(oud?.aantal || 0, nieuw.length), JSON.stringify([...samen].sort((a, b) => a[0] - b[0])));
    }
  })();
  return perDag.size;
}

/**
 * Je trainingen van een dag: `vensters` [van, tot] in ms, en van trainingen
 * zonder bekend tijdstip alleen de duur.
 */
function trainingenOp(datum, hartslag) {
  const vensters = [];
  const los = [];
  const voegToe = (begin, minuten) => {
    if (!minuten) return;
    if (begin) vensters.push([begin - VOORAF_MIN * MINUUT, begin + (minuten + NALOOP_MIN) * MINUUT]);
    else los.push(minuten);
  };
  db.prepare("SELECT started_at, duration_min, total_duration_min FROM cardio_logs WHERE date = ?").all(datum)
    .forEach((c) => voegToe(c.started_at, Math.max(c.duration_min || 0, c.total_duration_min || 0)));
  db.prepare("SELECT id, started_at, duration_min FROM workout_logs WHERE date = ?").all(datum).forEach((w) => {
    const opname = hartslag.get(w.id);
    if (w.started_at) voegToe(w.started_at, w.duration_min || opname?.duurMin);
    else voegToe(opname?.startedAt, opname?.startedAt ? Math.max(opname.duurMin, w.duration_min || 0) : w.duration_min);
  });
  return { vensters, los };
}

/** Haalt het stuk van `minuten` met de hoogste hartslag weg: daar zat de training zonder tijdstip vrijwel zeker. */
function zonderZwaarste(reeks, minuten, grens) {
  let beste = null;
  for (let i = 0, j = 0, som = 0; i < reeks.length; i++) {
    while (j < reeks.length && reeks[j][0] < reeks[i][0] + minuten * MINUUT) som += reeks[j++][1] - grens;
    if (!beste || som > beste.som) beste = { som, van: i, tot: j };
    som -= reeks[i][1] - grens;
  }
  return !beste || beste.som <= 0 ? reeks : [...reeks.slice(0, beste.van), ...reeks.slice(beste.tot)];
}

function periodes(reeks, { rust, drempel, grens, vensters }) {
  const uit = [];
  let groep = [];
  const sluit = () => {
    if (groep.length) {
      const [van, tot] = [groep[0][0], groep.at(-1)[0] + MEETAFSTAND_MIN * MINUUT];
      const minuten = Math.round((tot - van) / MINUUT);
      if (minuten >= MINIMAAL_MIN) {
        const bpm = reeks.filter((m) => m[0] >= van && m[0] < tot).map((m) => m[1]);
        const hartslag = bpm.reduce((a, b) => a + b, 0) / bpm.length;
        // Dezelfde formule als een wandeling op hartslag, zie computeSessionTSS.
        const punten = Math.round((minuten / 60) * ((hartslag - rust) / (drempel - rust)) ** 2 * 100);
        uit.push({ begin: van, eind: tot, minuten, hartslag: Math.round(hartslag), punten });
      }
    }
    groep = [];
  };
  for (const m of reeks) {
    if (m[1] < grens) continue;
    const vorige = groep.at(-1);
    // Een training tussen twee periodes maakt er geen één van.
    if (vorige && (m[0] - vorige[0] > GAT_MIN * MINUUT || vensters.some(([a, b]) => a < m[0] && b > vorige[0]))) sluit();
    groep.push(m);
  }
  sluit();
  return uit;
}

/**
 * Per gemeten dag de periodes waarin je buiten je trainingen om actief was.
 * @returns {{grens: number|null, dagen: Array<{datum, minuten, punten, periodes}>}} grens is null als je
 *   maximale of rusthartslag ontbreekt
 */
function dagactiviteit(van, tot) {
  const p = db.prepare("SELECT max_hr, resting_hr FROM profile WHERE id = 1").get();
  const rust = p?.resting_hr
    ?? db.prepare("SELECT AVG(resting_hr) AS r FROM (SELECT resting_hr FROM wellness_logs WHERE resting_hr IS NOT NULL ORDER BY date DESC LIMIT 28)").get().r;
  if (!p?.max_hr || !rust || rust >= p.max_hr) return { grens: null, dagen: [] };
  const drempel = calc.computeHrZones(p.max_hr, rust)[3].vanBpm;
  const grens = rust + GRENS * (drempel - rust);

  const hartslag = hartslagPerTraining();
  const dagen = db.prepare("SELECT * FROM dag_hartslag WHERE date BETWEEN ? AND ? ORDER BY date").all(van, tot).map((d) => {
    const { vensters, los } = trainingenOp(d.date, hartslag);
    let reeks = JSON.parse(d.metingen_json).map(([min, bpm]) => [d.begin_at + min * MINUUT, bpm])
      .filter(([ms]) => !vensters.some(([a, b]) => ms >= a && ms <= b));
    los.forEach((minuten) => { reeks = zonderZwaarste(reeks, minuten + NALOOP_MIN, grens); });
    const lijst = periodes(reeks, { rust, drempel, grens, vensters });
    const som = (veld) => lijst.reduce((s, x) => s + x[veld], 0);
    return { datum: d.date, minuten: som("minuten"), punten: som("punten"), periodes: lijst };
  });
  return { grens: Math.round(grens), dagen };
}

module.exports = { bewaarDaghartslag, dagactiviteit };
