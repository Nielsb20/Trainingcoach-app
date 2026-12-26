"use strict";
/** De analyse van een krachttraining: sets, plan, vorige keer, hartslag en het oordeel. */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/krachtdetail-selftest";
process.env.PORT = "3993";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const llm = require("../lib/llmProvider");
let vraag = null;
let aantal = 0;
llm.callCoachModel = async (v) => { vraag = v; aantal++; return { rawText: '{"analyse":"Goed.","tips":["Squat 82,5 kg"]}' }; };

const api = async (pad, method = "GET", body) => {
  const r = await fetch(`http://127.0.0.1:3993/api${pad}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: r.status === 204 ? null : await r.json() };
};
const vandaag = calc.todayStr();
const start = new Date(`${vandaag}T09:00:00`).getTime();
const MIN = 60000;

(async () => {
  require("../server");
  await new Promise((r) => setTimeout(r, 400));

  await api("/workout-logs", "POST", { id: "oud", date: "2026-01-05", dayName: "Dinsdag", durationMin: 40, rpe: 6,
    exercises: [{ name: "Squat", sets: [{ weight: 75, reps: 5 }] }] });
  const training = { id: "nu", date: vandaag, timeOfDay: "ochtend", dayName: "Dinsdag", durationMin: 30, rpe: 5, startedAt: start, exercises: [
    { name: "Squat", sets: [{ weight: 80, reps: 5, doneAt: start + 5 * MIN }, { weight: 80, reps: 5, doneAt: start + 8 * MIN }] },
    { name: "Plank", sets: [{ weight: 0, reps: 3 }] },
  ] };
  await api("/workout-logs", "POST", training);
  db.prepare(`INSERT INTO planned_sessions (id, date, type, description, status, discipline, completed_cardio_log_id, strength_targets_json)
    VALUES ('p', ?, 'Dinsdag', 'Licht', 'gedaan', 'kracht', 'nu', ?)`).run(vandaag, JSON.stringify([{ naam: "squat", sets: 2, herhalingen: 5, gewichtKg: 80 }]));

  let a = (await api("/kracht-sessies/nu")).body;
  assert.deepStrictEqual(a.berekend, { aantalSets: 3, volumeKg: 800, sRpe: 150, tussenSetsSec: 180 });
  assert.strictEqual(a.oefeningen[0].gepland.gewichtKg, 80);
  assert.deepStrictEqual(a.oefeningen[0].vorige, { datum: "2026-01-05", sets: [{ weight: 75, reps: 5 }], volumeKg: 375 });
  assert.strictEqual(a.oefeningen[1].vorige, null);
  assert.deepStrictEqual([a.hartslag, a.oefeningen[0].sets[0].tMin, a.feedback], [null, null, null]);
  assert.deepStrictEqual(a.eerder.map((e) => e.id), ["oud"]);
  assert.strictEqual((await api("/kracht-sessies/oud")).body.eerder.length, 0, "een latere training is geen vergelijking");
  assert.strictEqual((await api("/kracht-sessies/weg")).status, 404);
  console.log("  ok  sets naast het plan en de vorige keer");

  // De activiteit in Garmin begon twee minuten later dan de klok in de app.
  await api("/workout-logs/hartslag", "POST", { id: "garmin-act-1", date: vandaag, timeOfDay: "ochtend", startedAt: start + 2 * MIN,
    metingen: Array.from({ length: 337 }, (_, i) => [i * 5, i * 5 < 240 ? 100 : 140]) });
  a = (await api("/kracht-sessies/nu")).body;
  assert.deepStrictEqual(a.oefeningen[0].sets.map((s) => [s.tMin, s.hartslag]), [[3, 100], [6, 140]], "op de tijdlijn van de opname");
  assert.strictEqual(a.oefeningen[1].sets[0].tMin, null, "een set zonder tijd krijgt geen verzonnen plek");
  console.log("  ok  sets in de hartslag");

  await api("/workout-logs/nu", "PUT", { ...training, rpe: 6 });
  assert.strictEqual((await api("/kracht-sessies/nu")).body.oefeningen[0].sets[0].tMin, 3, "bewerken gooit de tijden niet weg");

  const eerste = (await api("/kracht-sessies/nu/feedback", "POST", {})).body;
  assert.strictEqual(eerste.analyse, "Goed.");
  const inhoud = JSON.parse(vraag.userContent).training;
  assert.deepStrictEqual(inhoud.oefeningen[0].gedaan, ["80 kg x 5", "80 kg x 5"]);
  assert.deepStrictEqual(inhoud.oefeningen[0].hartslag_bij_afvinken, [100, 140]);
  assert.strictEqual((await api("/kracht-sessies/nu/feedback", "POST", {})).body.uitCache, true);
  assert.strictEqual(aantal, 1, "een tweede keer kijken kost niets");
  await api("/kracht-sessies/nu/feedback", "POST", { force: true });
  assert.strictEqual(aantal, 2);
  assert.strictEqual((await api("/kracht-sessies/nu")).body.feedback.tips[0], "Squat 82,5 kg");
  await api("/workout-logs/nu", "DELETE");
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM session_feedback").get().n, 0);
  const { vormVooraf } = JSON.parse(vraag.userContent);
  assert.strictEqual(typeof vormVooraf.uitTraining, "number", "de vorm waarmee je begon gaat mee");
  assert.strictEqual(vormVooraf.uitHerstel, null, "geen nachten gemeten");
  console.log("  ok  het oordeel van de coach\n\nAlle tests voor de krachtanalyse geslaagd.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
