"use strict";
/** Wat de coach weet over FTP, kracht en eerdere oordelen, en de controle op te snel opbouwen. */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/coachinzicht-selftest";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const { ftpSchatting } = require("../lib/vermogen");
const { duurUitTekst, geplandePunten, weekGrens } = require("../lib/planBelasting");
const { controleerVoorstel } = require("../lib/coachControle");
const { buildCoachPayload } = require("./coach");

const dag = (n) => {
  const d = new Date(calc.todayStr() + "T00:00:00");
  d.setDate(d.getDate() + n);
  return calc.toDateStr(d);
};

// Duur en punten uit een plan
[["1u30 rustig", 90], ["2 uur duur z2", 120], ["1,5 uur", 90], ["60-80 minuten", 70], ["3x10 min drempel, totaal 75 min", 75],
  ["4x4 min VO2", null], ["1 tot 2 uur", 90], ["", null]].forEach(([t, m]) => assert.strictEqual(duurUitTekst(t), m, t));
const uur = (extra) => geplandePunten({ discipline: "cardio", type: "Fietsen", ...extra });
assert.strictEqual(uur({ structuur: [{ soort: "duur", minuten: 60, pctFtp: 100 }] }), 100);
assert.ok(uur({ description: "herstelrit, geen intervallen" }) < uur({ description: "1 uur duur" }));
assert.ok(uur({ description: "1 uur duur" }) < uur({ description: "1 uur intervallen" }));
assert.strictEqual(geplandePunten({ discipline: "kracht" }), 45);
assert.strictEqual(geplandePunten({ discipline: "kracht" }, { rpe: 8, duur: 60 }), 80);
console.log("  ok  punten van een geplande training");

// Te snel opbouwen
const reeks = Array.from({ length: 60 }, (_, i) => ({ date: dag(i - 59), tss: 13, ctl: 13, atl: 13, tsb: 0 }));
assert.deepStrictEqual(weekGrens(reeks), { gewend: 91, maximaal: 191 });
assert.strictEqual(weekGrens(null), null);
const rit = (n, minuten = 60) => ({ dag: dag(n), type: "Fietsen", invulling: "duur", blokken: [{ soort: "duur", minuten, pctFtp: 70 }] });
const kijk = (cardio, extra = {}) =>
  controleerVoorstel([], cardio, { workoutLogs: [], planning: [], datumVan: (d) => d, reeks, ...extra }).map((p) => p.soort);
assert.deepStrictEqual(kijk([rit(1), rit(3), rit(5)]), [], "147 punten past");
assert.deepStrictEqual(kijk([rit(1), rit(2), rit(3), rit(5, 120)]), ["opbouw"]);
assert.deepStrictEqual(kijk([rit(1), rit(4), rit(9), rit(12)]), [], "verspreid over twee weken past het");
assert.deepStrictEqual(kijk([rit(1), rit(4, 300)], { evenementen: [dag(4)] }), [], "je evenement mag zwaar zijn");
assert.deepStrictEqual(kijk([], { planning: [1, 2, 3, 4, 5].map((n) => ({ date: dag(n), discipline: "cardio", structuur: rit(n).blokken })) }), [], "zonder nieuw voorstel niets te melden");
assert.deepStrictEqual(kijk([rit(1), rit(2), rit(3), rit(5, 120)], { reeks: null }), []);
console.log("  ok  een te zware week gaat terug naar de coach");

// Sterker worden
const log = (n, kg, reps, naam = "Squat") => ({ date: dag(-n), exercises: [{ name: naam, sets: [{ weight: kg, reps }] }] });
const voortgang = (logs, gewicht) => calc.computeStrengthHistorySummary(logs, gewicht).voortgangPerOefening[0];
assert.strictEqual(voortgang([log(50, 60, 5), log(10, 65, 5), log(1, 40, 5)]).verschilProcent, 8, "een lichte training is geen achteruitgang");
assert.ok(voortgang([log(50, 60, 5), log(10, 60, 8)]).verschilProcent > 0, "meer herhalingen is vooruitgang");
assert.strictEqual(voortgang([log(50, 0, 8, "Bulgarian"), log(3, 0, 10, "Bulgarian")]).maat, "herhalingen");
assert.strictEqual(voortgang([log(50, 0, 5, "Pull up"), log(3, 5, 5, "Pull up")], 75).verschilProcent, 7);
assert.strictEqual(voortgang([log(200, 60, 5), log(2, 60, 5)]).verschilProcent, null, "te lang geleden om te vergelijken");
console.log("  ok  krachtvooruitgang");

// FTP
db.prepare("UPDATE profile SET ftp = 211, max_hr = 185, resting_hr = 50 WHERE id = 1").run();
const voegRit = db.prepare(`INSERT INTO cardio_logs (id, date, type, duration_min, avg_hr, avg_power, power_curve_json, hr_histogram_json)
  VALUES (?, ?, 'Fietsen', 60, ?, ?, ?, ?)`);
voegRit.run("rustig", dag(-5), 125, 130, JSON.stringify({ 480: 138, 1200: 134 }), JSON.stringify({ 125: 3600 }));
assert.strictEqual(ftpSchatting(), null, "uit een rustige rit volgt geen FTP");
voegRit.run("blokken", dag(-4), 145, 140, JSON.stringify({ 480: 171, 720: 157, 1200: 134, 1800: 143 }), JSON.stringify({ 130: 1800, 160: 900, 168: 400 }));
assert.strictEqual(ftpSchatting(), null, "tempoblokken van acht minuten zijn geen test");
let p = buildCoachPayload();
assert.strictEqual(p.vermogen.ftpWatt, 211);
assert.strictEqual(p.vermogen.ftpUitZwareInspanning, null);
assert.ok(p.vermogen.vermogenszonesWatt.length && p.vermogen.besteVermogens.length);
voegRit.run("voluit", dag(-3), 160, 205, JSON.stringify({ 480: 225, 1200: 215 }), JSON.stringify({ 130: 1800, 165: 1500 }));
assert.strictEqual(ftpSchatting().ftp, 204);
voegRit.run("sterk", dag(-2), null, 230, JSON.stringify({ 1200: 240 }), null);
assert.strictEqual(ftpSchatting().ftp, 228, "meer dan ingevuld is bewezen, ook zonder hartslag");
console.log("  ok  FTP alleen uit een zware inspanning");

// Eerdere oordelen
const oordeel = db.prepare("INSERT INTO session_feedback (cardio_log_id, date, analyse, tips_json) VALUES (?, ?, ?, ?)");
oordeel.run("a", dag(-40), "Oud.", "[]");
oordeel.run("b", dag(-3), "Te snel gestart.", '["Begin rustiger"]');
p = buildCoachPayload();
assert.deepStrictEqual(p.eerdereOordelen, [{ datum: dag(-3), oordeel: "Te snel gestart.", tips: ["Begin rustiger"] }]);
assert.ok(p.trainingsbelasting.puntenPerWeek.maximaal > p.trainingsbelasting.puntenPerWeek.gewend);
assert.deepStrictEqual(p.trainingsbelasting.vormVandaag.fitheidUit, { cardio: p.trainingsbelasting.ctlFitness, kracht: 0, actiefOverdag: 0 }, "met alleen ritten komt alle fitheid uit cardio");
console.log("  ok  de coach ziet zijn eerdere oordelen\n\nAlle tests voor het inzicht van de coach geslaagd.");
