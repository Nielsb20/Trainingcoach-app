"use strict";
/** Wanneer het Garmin-script moet ophalen: na een krachttraining en op de knop. */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/garminophalen-selftest";
process.env.PORT = "3994";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const g = require("../lib/garminOphalen");
const { bewaarOpname } = require("../lib/krachtHartslag");

const MIN = 60000;
// Midden op de dag, zodat de test niet over middernacht struikelt.
const t0 = new Date(`${calc.todayStr()}T12:00:00`).getTime();
const log = (id, op, datum = calc.todayStr()) =>
  db.prepare("INSERT INTO workout_logs (id, date, duration_min, created_at) VALUES (?, ?, 40, ?)")
    .run(id, datum, new Date(op).toISOString().slice(0, 19).replace("T", " "));
const klaar = (nu) => g.resultaat({ gelukt: true, melding: "ok" }, nu);

(async () => {
  assert.strictEqual(g.status(t0).actief, false, "nog nooit langs geweest");
  assert.strictEqual(g.opdracht(t0), false, "niets te doen");
  assert.strictEqual(g.status(t0).actief, true);

  log("oud", t0, "2020-01-01");
  assert.strictEqual(g.status(t0).volgendeAt, null, "een oude training achteraf invullen telt niet");
  log("a", t0);
  assert.strictEqual(g.status(t0).volgendeAt, t0 + 15 * MIN);
  assert.strictEqual(g.opdracht(t0 + 14 * MIN), false);
  assert.strictEqual(g.opdracht(t0 + 15 * MIN), true, "een kwartier na het opslaan");
  assert.strictEqual(g.opdracht(t0 + 16 * MIN), false, "niet nog eens zolang hij loopt");
  assert.strictEqual(g.status(t0 + 16 * MIN).bezig, true);
  klaar(t0 + 17 * MIN);
  assert.strictEqual(g.opdracht(t0 + 30 * MIN), false);
  assert.strictEqual(g.opdracht(t0 + 45 * MIN), true, "zonder hartslag nog één keer");
  klaar(t0 + 46 * MIN);
  assert.strictEqual(g.opdracht(t0 + 120 * MIN), false, "en dan is het klaar");

  log("b", t0 + 120 * MIN);
  bewaarOpname({ id: "x", workoutLogId: "b", date: calc.todayStr(), metingen: [[0, 100], [2400, 120]] });
  assert.strictEqual(g.opdracht(t0 + 136 * MIN), true);
  klaar(t0 + 137 * MIN);
  assert.strictEqual(g.status(t0 + 137 * MIN).volgendeAt, null, "hartslag compleet: geen tweede poging");
  console.log("  ok  een kwartier na een krachttraining, met één herkansing");

  g.vraag(t0 + 138 * MIN);
  assert.strictEqual(g.opdracht(t0 + 138 * MIN), false, "niet vlak na de vorige");
  assert.strictEqual(g.status(t0 + 138 * MIN).wacht, true, "maar de klik blijft staan");
  assert.strictEqual(g.opdracht(t0 + 140 * MIN), true);
  assert.strictEqual(g.status(t0 + 151 * MIN).bezig, false, "een vastgelopen script houdt niets tegen");
  g.resultaat({ gelukt: false, melding: "429" }, t0 + 152 * MIN);
  assert.deepStrictEqual([g.status().gelukt, g.status().melding], [false, "429"]);
  console.log("  ok  de knop");

  db.exec("DELETE FROM workout_logs; UPDATE garmin_ophalen SET gevraagd_at=NULL, gestart_at=NULL, klaar_at=NULL");
  g.vraagNacht(t0);
  assert.strictEqual(g.opdracht(t0), true, "de nacht ontbreekt: vanzelf ophalen");
  klaar(t0 + MIN);
  g.vraagNacht(t0 + 10 * MIN);
  assert.strictEqual(g.opdracht(t0 + 10 * MIN), false, "niet bij elke keer openen opnieuw");
  g.vraagNacht(t0 + 21 * MIN);
  assert.strictEqual(g.opdracht(t0 + 21 * MIN), true);
  klaar(t0 + 22 * MIN);
  db.prepare("INSERT INTO wellness_logs (date, sleep_minutes) VALUES (?, 440)").run(calc.todayStr());
  g.vraagNacht(t0 + 60 * MIN);
  assert.strictEqual(g.opdracht(t0 + 60 * MIN), false, "de nacht is er al");
  console.log("  ok  de nacht die nog ontbreekt");

  db.exec("DELETE FROM workout_logs; UPDATE garmin_ophalen SET gezien_at=NULL, gevraagd_at=NULL, gestart_at=NULL, klaar_at=NULL");
  require("../server");
  await new Promise((r) => setTimeout(r, 400));
  const post = (pad, body) => fetch(`http://127.0.0.1:3994/api/garmin${pad}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}),
  }).then((r) => r.json());
  assert.strictEqual((await post("/opdracht")).ophalen, false);
  assert.strictEqual((await post("/ophalen")).wacht, true);
  assert.strictEqual((await post("/opdracht")).ophalen, true);
  await post("/resultaat", { gelukt: true, melding: "1 krachtactiviteit" });
  const s = await (await fetch("http://127.0.0.1:3994/api/garmin")).json();
  assert.deepStrictEqual([s.gelukt, s.bezig, s.melding], [true, false, "1 krachtactiviteit"]);
  console.log("  ok  via de API\n\nAlle tests voor Garmin ophalen geslaagd.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
