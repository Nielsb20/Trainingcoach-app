"use strict";

/**
 * dagactiviteit.js — hoeveel je bewoog buiten je trainingen om: klussen, tuinieren,
 * een dag op de been.
 *
 * Garmin houdt de hele dag je hartslag bij. Bewaard wordt alleen de grove reeks;
 * de periodes worden bij het lezen berekend. Een rit die pas later binnenkomt
 * valt er dan alsnog uit, en een andere rusthartslag werkt door in alle dagen.
 *
 * Het telt mee in je belasting en vorm, standaard voor de helft: je hartslag
 * stijgt ook door warmte, stress en tillen, en je wordt er minder fitter van dan
 * van een training. Per dag kun je zelf licht, gewoon of zwaar kiezen.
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

/** Welk deel van de punten meetelt. De gewichten zijn een keuze, geen gemeten wet. */
const DEEL = { niet: 0, licht: 0.25, gewoon: 0.5, zwaar: 0.75 };
// Zoveel slagen boven je normaal in de nacht ervoor kan ziekte zijn; dan is een
// hoge hartslag overdag geen inspanning en vragen we het eerst.
const NACHT_VERHOOGD_BPM = 5;
const NACHT_MIN = 7;
// Onder dit aantal punten maakt het voor je vorm niets uit en is vragen alleen lastig.
const VRAAG_VANAF = 10;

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
 * Was je hartslag in de nacht vóór deze dag al duidelijk hoger dan normaal? De
 * nacht erna zegt niets: die is na zwaar werk ook hoger.
 */
function nachtVerhoogd(datum) {
  const nu = db.prepare("SELECT sleeping_hr AS hr FROM wellness_logs WHERE date = ?").get(datum)?.hr;
  if (!nu) return false;
  const eerder = db.prepare("SELECT sleeping_hr AS hr FROM wellness_logs WHERE date < ? AND sleeping_hr IS NOT NULL ORDER BY date DESC LIMIT 28").all(datum);
  return eerder.length >= NACHT_MIN && nu - eerder.reduce((s, r) => s + r.hr, 0) / eerder.length >= NACHT_VERHOOGD_BPM;
}

/**
 * Per gemeten dag de periodes waarin je buiten je trainingen om actief was.
 *
 * `volledig` zijn de punten als het een wandeling was geweest, `punten` wat
 * ervan meetelt. `controleren` is waar als er eerst een vraag openstaat; tot je
 * kiest telt die dag niet mee.
 *
 * @returns {{grens: number|null, dagen: Array<{datum, minuten, volledig, punten, keuze, controleren, periodes}>}}
 *   grens is null als je maximale of rusthartslag ontbreekt
 */
function dagactiviteit(van, tot) {
  const p = db.prepare("SELECT max_hr, resting_hr FROM profile WHERE id = 1").get();
  const rust = p?.resting_hr
    ?? db.prepare("SELECT AVG(resting_hr) AS r FROM (SELECT resting_hr FROM wellness_logs WHERE resting_hr IS NOT NULL ORDER BY date DESC LIMIT 28)").get().r;
  if (!p?.max_hr || !rust || rust >= p.max_hr) return { grens: null, dagen: [] };
  const drempel = calc.computeHrZones(p.max_hr, rust)[3].vanBpm;
  const grens = rust + GRENS * (drempel - rust);

  const hartslag = hartslagPerTraining();
  const keuzes = new Map(db.prepare("SELECT date, keuze FROM dag_actief_keuze").all().map((k) => [k.date, k.keuze]));
  const dagen = db.prepare("SELECT * FROM dag_hartslag WHERE date BETWEEN ? AND ? ORDER BY date").all(van, tot).map((d) => {
    const { vensters, los } = trainingenOp(d.date, hartslag);
    let reeks = JSON.parse(d.metingen_json).map(([min, bpm]) => [d.begin_at + min * MINUUT, bpm])
      .filter(([ms]) => !vensters.some(([a, b]) => ms >= a && ms <= b));
    los.forEach((minuten) => { reeks = zonderZwaarste(reeks, minuten + NALOOP_MIN, grens); });
    const lijst = periodes(reeks, { rust, drempel, grens, vensters });
    const som = (veld) => lijst.reduce((s, x) => s + x[veld], 0);
    const volledig = som("punten");
    const keuze = keuzes.get(d.date) ?? null;
    const controleren = !keuze && volledig * DEEL.gewoon >= VRAAG_VANAF
      && !vensters.length && !los.length && nachtVerhoogd(d.date);
    return {
      datum: d.date, minuten: som("minuten"), volledig,
      punten: controleren ? 0 : Math.round(volledig * DEEL[keuze ?? "gewoon"]),
      keuze, controleren, periodes: lijst,
    };
  });
  return { grens: Math.round(grens), dagen };
}

/**
 * Alle dagen die meetellen, voor computeForm. Je vorm wordt vaak opgevraagd en
 * dit leest elke dag opnieuw uit, dus het blijft staan tot er iets in de database
 * verandert.
 */
let bewaard = { stand: null, dagen: [] };
function actiefVoorVorm() {
  const stand = db.prepare("SELECT total_changes() AS n").get().n;
  if (bewaard.stand !== stand) {
    bewaard = { stand, dagen: dagactiviteit("0000-00-00", "9999-99-99").dagen.filter((d) => d.punten > 0) };
  }
  return bewaard.dagen;
}

/** Legt vast hoe zwaar een dag was; null zet hem terug op de standaard. */
function kiesActief(datum, keuze) {
  if (keuze === null) db.prepare("DELETE FROM dag_actief_keuze WHERE date = ?").run(datum);
  else db.prepare("INSERT OR REPLACE INTO dag_actief_keuze (date, keuze) VALUES (?, ?)").run(datum, keuze);
}

/**
 * Maakt van de periodes tussen `begin` en `eind` alsnog één wandeling, die net
 * als elke training volledig meetelt. Uit "actief overdag" verdwijnen ze vanzelf,
 * en komen terug als je de wandeling verwijdert.
 * @returns {string|null} id van de wandeling, null als er in die tijd niets staat
 */
function maakWandeling(datum, begin, eind) {
  const dag = dagactiviteit(datum, datum).dagen[0];
  const deel = (dag?.periodes || []).filter((p) => p.begin >= begin && p.eind <= eind);
  if (!deel.length) return null;
  const minuten = deel.reduce((s, p) => s + p.minuten, 0);
  const id = `wandeling-${deel[0].begin}`;
  db.prepare(
    `INSERT INTO cardio_logs (id, date, type, duration_min, total_duration_min, avg_hr, started_at, source, notes)
     VALUES (?, ?, 'Wandelen', ?, ?, ?, ?, 'garmin', 'Gemaakt van actief overdag')`
  ).run(id, datum, minuten, Math.round((deel.at(-1).eind - deel[0].begin) / MINUUT),
    Math.round(deel.reduce((s, p) => s + p.hartslag * p.minuten, 0) / minuten), deel[0].begin);
  return id;
}

module.exports = { DEEL, actiefVoorVorm, bewaarDaghartslag, dagactiviteit, kiesActief, maakWandeling };
