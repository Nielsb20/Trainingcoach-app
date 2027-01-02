"use strict";

/**
 * vermogen.js — wat je ritten over je FTP en je duurvermogen zeggen.
 *
 * Gedeeld door het scherm Zones en FTP en door de coach, zodat die twee
 * dezelfde cijfers zien.
 */
const { db } = require("../db/db");
const calc = require("./calculations");

const profielVan = () => db.prepare("SELECT * FROM profile WHERE id = 1").get() || {};
const terug = (dagen) => {
  const d = new Date(calc.todayStr() + "T00:00:00");
  d.setDate(d.getDate() - dagen);
  return calc.toDateStr(d);
};
const lees = (json) => (json ? JSON.parse(json) : null);

/**
 * Je FTP uit ritten van de laatste `dagen` dagen, of null.
 *
 * De bekende rekenregel (95% van je beste 20 minuten) geldt alleen voor een
 * inspanning die je voluit deed. Uit rustige ritten kwam er zo 127 W uit bij
 * iemand met een FTP van 211, en uit tempoblokken van acht minuten 154 W.
 * Lager dan ingevuld telt daarom alleen na minstens twintig minuten met een
 * hartslag die bij voluit rijden hoort. Komt er meer uit dan je hebt ingevuld,
 * dan telt het altijd: dat vermogen heb je dan gewoon geleverd.
 */
function ftpSchatting(dagen = 90) {
  const profiel = profielVan();
  // Een tempoblok komt met wat oplopende hartslag al in zone 4; dit ligt hoger.
  const voluitBpm = profiel.max_hr
    ? (profiel.resting_hr ? profiel.resting_hr + 0.85 * (profiel.max_hr - profiel.resting_hr) : 0.88 * profiel.max_hr)
    : Infinity;
  const ritten = db
    .prepare("SELECT date, type, sub_type, power_curve_json, hr_histogram_json FROM cardio_logs WHERE power_curve_json IS NOT NULL AND power_estimated IS NOT 1 AND date >= ?")
    .all(terug(dagen))
    .filter((r) => r.sub_type !== "ebike" && calc.baseSportOf(r.type) === "Fietsen");
  let beste = null;
  for (const r of ritten) {
    const secVoluit = Object.entries(lees(r.hr_histogram_json) || {})
      .reduce((s, [bpm, sec]) => s + (Number(bpm) >= voluitBpm ? sec : 0), 0);
    for (const k of calc.ftpCandidates(lees(r.power_curve_json))) {
      const voluit = k.duurSec >= 1200 && secVoluit >= k.duurSec * 0.8;
      if (!voluit && !(profiel.ftp && k.ftp > profiel.ftp)) continue;
      if (!beste || k.ftp > beste.ftp) beste = { ftp: k.ftp, basis: k.basis, datum: r.date };
    }
  }
  return beste;
}

/** Vermogen per hartslag boven rust: hetzelfde vermogen met een lagere hartslag is een hogere waarde. */
function efficientie(van, tot, rust) {
  const w = db
    .prepare("SELECT type, sub_type, duration_min, avg_hr, avg_power, weighted_avg_power FROM cardio_logs WHERE date > ? AND date <= ? AND avg_hr > 0 AND avg_power > 0 AND power_estimated IS NOT 1 AND duration_min >= 30")
    .all(van, tot)
    .filter((r) => r.sub_type !== "ebike" && calc.baseSportOf(r.type) === "Fietsen" && r.avg_hr - rust > 20)
    .map((r) => (r.weighted_avg_power || r.avg_power) / (r.avg_hr - rust));
  return w.length >= 2 ? { ritten: w.length, waarde: Math.round((w.reduce((a, b) => a + b, 0) / w.length) * 100) / 100 } : null;
}

/** Alles over vermogen wat de coach nodig heeft om watts te kunnen noemen. */
function vermogenVoorCoach() {
  const profiel = profielVan();
  const rijen = db.prepare("SELECT date, power_curve_json FROM cardio_logs WHERE power_curve_json IS NOT NULL AND power_estimated IS NOT 1").all();
  if (!profiel.ftp && !rijen.length) return null;
  const curve = (r) => calc.mergePowerCurves(r.map((x) => lees(x.power_curve_json))) || {};
  const ooit = curve(rijen);
  const recent = curve(rijen.filter((r) => r.date >= terug(90)));
  const gewicht = db.prepare("SELECT weight_kg FROM weight_logs ORDER BY date DESC LIMIT 1").get()?.weight_kg;
  const rust = profiel.resting_hr || 0;
  const nu = efficientie(terug(28), calc.todayStr(), rust);
  const eerder = efficientie(terug(84), terug(28), rust);
  return {
    ftpWatt: profiel.ftp ?? null,
    ftpBevestigdOp: profiel.ftp_bevestigd_op ?? null,
    ftpWattPerKg: calc.computeWattsPerKg(profiel.ftp, gewicht),
    vermogenszonesWatt: profiel.ftp
      ? calc.computePowerZones(profiel.ftp).map((z) => ({ zone: z.zone, naam: z.naam, van: z.vanW, tot: z.totW }))
      : null,
    ftpUitZwareInspanning: ftpSchatting(),
    besteVermogens: [60, 300, 1200, 3600]
      .filter((d) => ooit[d])
      .map((d) => ({ minuten: d / 60, laatste90Dagen: recent[d] ?? null, ooit: ooit[d] })),
    wattPerHartslagBovenRust: nu && eerder ? { laatste4Weken: nu, de8WekenErvoor: eerder } : null,
  };
}

/** Welke FTP vanaf welke dag gold, oudste eerst; zie calc.ftpOpDatum. */
const ftpHistorie = () => db.prepare("SELECT datum, ftp FROM ftp_historie WHERE vervallen = 0 ORDER BY datum").all();

/**
 * Houdt de geschiedenis bij vlak voordat een FTP in het profiel komt, en geeft
 * de datum waarop hij is bevestigd.
 *
 * Per dag geldt hooguit één FTP, en de laatste telt: tijdens het typen wordt ook
 * een half getal opgeslagen. Kom je dezelfde dag weer uit op de FTP die er al
 * gold, dan is er niets veranderd. Blijft de FTP gelijk, dan wint de nieuwste
 * bevestiging, zodat een scherm dat nog openstond hem niet terugzet.
 */
function noteerFtp(ftp, bevestigdOp) {
  const vorig = profielVan();
  const nieuw = ftp || null;
  if (nieuw === (vorig.ftp || null)) {
    return nieuw ? [bevestigdOp, vorig.ftp_bevestigd_op].filter(Boolean).sort().pop() ?? null : null;
  }
  const vandaag = calc.todayStr();
  const voegToe = db.prepare("INSERT INTO ftp_historie (datum, ftp) VALUES (?, ?)");
  // De FTP van voor deze lijst: sinds wanneer hij gold is onbekend.
  if (vorig.ftp && !ftpHistorie().length) voegToe.run("", vorig.ftp);
  db.prepare("UPDATE ftp_historie SET vervallen = 1 WHERE datum = ?").run(vandaag);
  if (nieuw && ftpHistorie().pop()?.ftp !== nieuw) voegToe.run(vandaag, nieuw);
  return nieuw ? vandaag : null;
}

module.exports = { ftpSchatting, vermogenVoorCoach, ftpHistorie, noteerFtp };
