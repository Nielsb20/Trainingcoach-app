"use strict";

/** RPE bij cardio, pauzes, vorm vooruit en de weekterugblik. */
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "vooruit-"));

const express = require("express");
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const { plusDagen, vormVooruit } = require("../lib/vormVooruit");
const { gevoelPerRit } = require("../lib/gevoel");
const { detectSignals } = require("../lib/automation");
const { weekterugblik } = require("../lib/weekterugblik");
const { buildCoachPayload } = require("./coach");
const planned = require("./planned");

const vandaag = calc.todayStr();
const dag = (n) => plusDagen(vandaag, n);
const ok = (naam) => console.log(`ok - ${naam}`);
const rit = (id, n, extra = {}) => {
  const r = { duration_min: 60, avg_power: 140, rpe: null, avg_hr: null, ...extra };
  db.prepare("INSERT INTO cardio_logs (id, date, type, duration_min, avg_power, avg_hr, rpe, source) VALUES (?, ?, 'Fietsen', ?, ?, ?, ?, 'manual')")
    .run(id, dag(n), r.duration_min, r.avg_power, r.avg_hr, r.rpe);
};
const plan = (id, n, extra = {}) => {
  const p = { type: "Fietsen", description: "60 min duur", discipline: "cardio", status: "gepland", ...extra };
  db.prepare("INSERT INTO planned_sessions (id, date, type, description, discipline, status) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, dag(n), p.type, p.description, p.discipline, p.status);
};

(async () => {
  const app = express();
  app.use(express.json());
  app.use("/cardio-logs", require("./cardioLogs").router);
  app.use("/planned", planned.router);
  app.use("/pauzes", require("./pauzes"));
  app.use("/week", require("./week"));
  const server = http.createServer(app).listen(0);
  const vraag = async (pad, method = "GET", body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${pad}`, {
      method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body),
    });
    return { status: r.status, body: r.status === 204 ? null : await r.json() };
  };

  assert.strictEqual(vormVooruit(), null);
  assert.strictEqual((await vraag("/planned/vooruit")).body, null);
  ok("zonder trainingen geen vorm vooruit");

  db.prepare("UPDATE profile SET ftp = 200, max_hr = 185, resting_hr = 50 WHERE id = 1").run();
  [-30, -26, -22, -18].forEach((n) => rit(`r${n}`, n, { rpe: 4 }));
  rit("r-5", -5);
  assert.strictEqual((await vraag("/cardio-logs/r-5/rpe", "PATCH", { rpe: 11 })).status, 400);
  assert.strictEqual((await vraag("/cardio-logs/bestaat-niet/rpe", "PATCH", { rpe: 5 })).status, 404);
  assert.strictEqual((await vraag("/cardio-logs/r-5/rpe", "PATCH", { rpe: 6 })).body.rpe, 6);
  assert.strictEqual((await vraag("/cardio-logs")).body.find((c) => c.id === "r-5").rpe, 6);
  assert.deepStrictEqual({ ...gevoelPerRit().get("r-5"), date: 0 }, { date: 0, type: "Fietsen", rpe: 6, normaal: 4, verschil: 2, aantal: 4 });
  rit("zwaar", -3, { avg_power: 190, rpe: 8 });
  assert.strictEqual(gevoelPerRit().has("zwaar"), false);
  ok("RPE wordt bewaard en alleen met vergelijkbare ritten vergeleken");

  const { insertSession } = require("./strava");
  insertSession({ id: "r-5", date: dag(-5), type: "Fietsen", duration_min: 60, avg_power: 140 }, "strava");
  assert.strictEqual(db.prepare("SELECT rpe FROM cardio_logs WHERE id = 'r-5'").get().rpe, 6);
  ok("een update van Strava laat je RPE staan");

  assert.strictEqual(calc.computeSessionTSS({ duration_min: 60, rpe: 5 }, 200, null).tss, 50);
  assert.strictEqual(calc.computeSessionTSS({ duration_min: 60, avg_power: 100, rpe: 9 }, 200, null).tss, 25);
  ok("RPE telt als belasting, maar alleen als er niets gemeten is");

  const codes = (gevoel) => detectSignals({ today: vandaag, gevoel }).map((s) => s.code);
  const g = (n, verschil) => ({ date: dag(n), rpe: 6, normaal: 4.5, verschil });
  assert.deepStrictEqual(codes([g(-4, 1.5), g(-2, 2)]), ["voelt_zwaar"]);
  assert.deepStrictEqual(codes([g(-4, 2), g(-2, 0)]), []);
  assert.deepStrictEqual(codes([g(-20, 2), g(-2, 2)]), []);
  ok("twee zware dagen op rij geven een signaal, een enkele niet");

  // Vooruit: punten van vandaag en morgen, en de vorm waarmee je de dag begint.
  plan("p1", 1, { description: "120 min duur" });
  const v = vormVooruit();
  assert.strictEqual(v.dagen.length, 15);
  const { ctl, atl } = require("../lib/vorm").vormOp();
  const naVandaag = [ctl, atl];
  assert.strictEqual(v.dagen[1].vorm, Math.round((naVandaag[0] - naVandaag[1]) * 10) / 10);
  const na = [ctl + (v.dagen[1].punten - ctl) / 42, atl + (v.dagen[1].punten - atl) / 7];
  assert.ok(v.dagen[1].punten > 80);
  assert.strictEqual(v.dagen[2].vorm, Math.round((na[0] - na[1]) * 10) / 10);
  assert.ok(v.dagen[14].vorm > v.dagen[2].vorm);
  assert.strictEqual(v.gevuldTot, dag(1));
  ok("de vorm zakt na een zware dag en herstelt met rust");

  db.prepare("INSERT INTO events (id, name, date) VALUES ('e', 'Toertocht', ?)").run(dag(30));
  assert.strictEqual(vormVooruit().dagen.length, 31);
  assert.strictEqual(vormVooruit().evenement.zeker, false);
  plan("p2", 27);
  assert.strictEqual(vormVooruit().evenement.zeker, true);
  ok("kijkt door tot het evenement en zegt of de planning tot dan gevuld is");

  [2, 3, 4, 5].forEach((n) => plan(`druk${n}`, n, { description: "3 uur duur" }));
  assert.ok(vormVooruit().teVeel.totaal > vormVooruit().teVeel.gewend);
  ok("waarschuwt voor een week die veel zwaarder is dan normaal");

  // Pauze
  assert.strictEqual((await vraag("/pauzes/x", "PUT", { van: dag(5), tot: dag(1), reden: "vakantie" })).status, 400);
  assert.strictEqual((await vraag("/pauzes/x", "PUT", { van: dag(1), tot: dag(5), reden: "zomaar" })).status, 400);
  plan("gemist", -2);
  plan("gemist-na", -7);
  await vraag("/pauzes/x", "PUT", { van: dag(-2), tot: dag(5), reden: "vakantie" });
  const { body } = await vraag(`/planned?from=${dag(-7)}&to=${dag(7)}`);
  assert.strictEqual(body.plans.find((p) => p.id === "gemist").inPauze, true);
  assert.strictEqual(body.samenvatting.overgeslagen, 1);
  assert.strictEqual(body.samenvatting.gepland, 0);
  assert.strictEqual(body.pauzes.length, 1);
  assert.strictEqual(vormVooruit().teVeel, null);
  assert.deepStrictEqual(planned.getPlanVersusGedaan().sessies.filter((s) => s.datum === dag(-2)), []);
  ok("wat in een pauze valt is niet gepland en niet overgeslagen");

  db.prepare("INSERT INTO coach_history (id, date, cardio_voorstel_json) VALUES ('c', ?, ?)").run(
    new Date().toISOString(), JSON.stringify([{ dag: dag(2), type: "Fietsen", invulling: "x" }, { dag: dag(8), type: "Fietsen", invulling: "x" }]));
  const voorstel = planned.createProposalsFromCoachEntry("c");
  assert.deepStrictEqual([voorstel.created.map((c) => c.date), voorstel.skipped.map((s) => s.datum)], [[dag(8)], [dag(2)]]);
  const payload = buildCoachPayload();
  assert.strictEqual(payload.pauzes[0].stand, "loopt nu");
  assert.strictEqual(payload.vormVooruit.perDag.length, 14);
  assert.strictEqual(payload.recenteCardio.find((c) => c.datum === dag(-5)).rpeNormaalBijZoNRit, 4);
  ok("de coach plant niets in een pauze en krijgt RPE, pauzes en vorm vooruit mee");

  const backup = require("../lib/backup").buildBackup();
  assert.strictEqual(backup.tabellen.pauzes.length, 1);
  assert.strictEqual(backup.cardioLogs.find((c) => c.id === "r-5").rpe, 6);
  ok("pauzes en RPE zitten in de back-up");

  await vraag("/pauzes/x", "DELETE");
  assert.strictEqual((await vraag(`/planned?from=${dag(-7)}&to=${dag(7)}`)).body.samenvatting.overgeslagen, 2);
  ok("na het weghalen van een pauze is alles zoals het was");

  // Weekterugblik, op een week die helemaal voorbij is.
  const week = weekterugblik(dag(-5));
  assert.strictEqual(calc.weekdayNameForDate(week.van), "Maandag");
  assert.ok(week.sessies.some((s) => s.status === "extra" && s.gedaan.rpe === 6));
  assert.ok(week.voeldeZwaarder.some((x) => x.datum === dag(-5) && x.normaal === 4));
  assert.ok(week.punten.week > 0);
  assert.ok(week.sessies.filter((s) => s.gedaan).every((s) => s.id), "wat je deed is te openen");
  const oud = weekterugblik(dag(-200));
  assert.deepStrictEqual([oud.minuten.normaal, oud.punten?.normaal ?? null], [null, null], "niets om mee te vergelijken");
  assert.deepStrictEqual([oud.sessies, oud.krachtRecords, oud.lopend], [[], [], false]);
  assert.strictEqual((await vraag("/week?datum=gisteren")).status, 400);
  assert.strictEqual((await vraag(`/week/${dag(20)}/oordeel`, "POST", {})).status, 400);
  const log = (id, n, kg) => {
    db.prepare("INSERT INTO workout_logs (id, date, day_name) VALUES (?, ?, 'A')").run(id, dag(n));
    db.prepare("INSERT INTO workout_log_exercises (id, workout_log_id, name, sort_order) VALUES (?, ?, 'Squat', 0)").run(`${id}-e`, id);
    db.prepare("INSERT INTO workout_log_sets (exercise_id, weight, reps, sort_order) VALUES (?, ?, 5, 0)").run(`${id}-e`, kg);
  };
  log("k1", -33, 60);
  log("k2", -19, 65);
  assert.strictEqual(weekterugblik(dag(-19)).krachtRecords[0].naam, "Squat");
  ok("de weekterugblik telt trainingen, belasting, gevoel en krachtrecords");

  const llm = require("../lib/llmProvider");
  let gestuurd = null;
  llm.callCoachModel = async (x) => { gestuurd = JSON.parse(x.userContent); return { rawText: '{"analyse":"Goede week.","tips":["Rustig aan."]}' }; };
  assert.strictEqual((await vraag(`/week/${dag(-5)}/oordeel`, "POST", {})).body.analyse, "Goede week.");
  assert.strictEqual(gestuurd.week.van, week.van);
  gestuurd = null;
  assert.strictEqual((await vraag(`/week/${dag(-5)}/oordeel`, "POST", {})).body.uitCache, true);
  assert.strictEqual(gestuurd, null);
  assert.strictEqual(weekterugblik(dag(-5)).oordeel.analyse, "Goede week.");
  ok("het oordeel over een week wordt één keer gevraagd en bewaard");

  server.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
