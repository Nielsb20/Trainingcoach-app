"use strict";
/** De hartslag van een horloge of band bij de training die je in de app logde. */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/krachthartslag-selftest";
process.env.PORT = "3995";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const { hartslagPerTraining } = require("../lib/krachtHartslag");
const { buildBackup } = require("../lib/backup");
const { buildCoachPayload } = require("./coach");

const vandaag = calc.todayStr();
const URL_ = "http://127.0.0.1:3995/api";
const echt = global.fetch;
let activiteiten = {};
let opgehaald = [];
global.fetch = async (url, opties) => {
  if (!String(url).includes("strava.com")) return echt(url, opties);
  opgehaald.push(String(url));
  const json = (body) => new Response(JSON.stringify(body), { status: 200 });
  if (String(url).includes("/athlete/activities")) return json(Object.values(activiteiten));
  const id = String(url).match(/activities\/(\d+)/)[1];
  if (String(url).includes("/streams")) {
    const n = 1200;
    return json({ time: { data: Array.from({ length: n }, (_, i) => i) }, heartrate: { data: Array.from({ length: n }, (_, i) => (i < 600 ? 100 : 140)) } });
  }
  return json(activiteiten[id]);
};
const activiteit = (id, uur, minuten, hr) => ({
  id, sport_type: "WeightTraining", name: "Kracht", start_date_local: `${vandaag}T${uur}:00:00Z`,
  elapsed_time: minuten * 60, average_heartrate: hr, max_heartrate: hr && hr + 30, calories: 300,
});
const api = (pad, method = "GET", body) =>
  echt(URL_ + pad, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
const sync = async () => (await api("/strava/sync", "POST", {})).json();
const log = (id, extra) => db.prepare("INSERT INTO workout_logs (id, date, time_of_day, duration_min) VALUES (?, ?, ?, ?)")
  .run(id, vandaag, extra?.moment ?? null, extra?.duur ?? null);

(async () => {
  require("../server");
  await new Promise((r) => setTimeout(r, 400));
  db.prepare("UPDATE strava_tokens SET access_token='x', refresh_token='y', expires_at=9999999999 WHERE id=1").run();

  // Van vóór deze functie: Strava stond al als bekeken, zonder hartslag.
  activiteiten = { 11: activiteit(11, "09", 50, 112) };
  db.prepare("INSERT INTO strava_imported_activities (strava_activity_id, cardio_log_id, analysis_version) VALUES (11, NULL, 99)").run();
  await sync();
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM cardio_logs").get().n, 0, "kracht wordt geen cardio");
  assert.strictEqual(hartslagPerTraining().size, 0, "nog niets gelogd om hem aan te hangen");
  opgehaald = [];
  await sync();
  assert.strictEqual(opgehaald.length, 1, "wat binnen is wordt niet elke keer opnieuw opgehaald");

  log("a", { moment: "ochtend", duur: 48 });
  let [t] = await (await api("/workout-logs")).json();
  assert.deepStrictEqual([t.hartslag.gemiddeld, t.hartslag.max, t.hartslag.duurMin], [112, 142, 50]);
  assert.strictEqual(t.hartslag.verloop[0].gemHartslag, 100);
  assert.strictEqual(t.hartslag.verloop.at(-1).gemHartslag, 140);
  const plan = await (await api(`/planned?from=${vandaag}&to=${vandaag}`)).json();
  assert.strictEqual(plan.krachttrainingen[0].avgHr, 112);
  assert.strictEqual(buildCoachPayload().recenteKrachttrainingen[0].gem_hartslag, 112);
  console.log("  ok  opname en training vinden elkaar, ook als je pas later logt");

  activiteiten[12] = activiteit(12, "19", 30, 125);
  activiteiten[13] = activiteit(13, "20", 10, null);
  log("b", { moment: "avond", duur: 30 });
  await sync();
  let m = hartslagPerTraining();
  assert.deepStrictEqual([m.get("a").gemiddeld, m.get("b").gemiddeld], [112, 125], "twee op een dag: het moment beslist");
  db.prepare("UPDATE workout_logs SET date = '2020-01-01' WHERE id = 'b'").run();
  m = hartslagPerTraining();
  assert.deepStrictEqual([m.get("a").gemiddeld, m.has("b")], [112, false]);
  opgehaald = [];
  await sync();
  assert.strictEqual(opgehaald.length, 1, "ook een opname zonder hartslag is bekeken");
  console.log("  ok  elke opname hoort bij één training");

  assert.strictEqual(buildBackup().tabellen.kracht_opnames.length, 3);
  await api("/strava/webhook", "POST", { object_type: "activity", aspect_type: "delete", object_id: 11 });
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(hartslagPerTraining().get("a").gemiddeld, 125, "weg op Strava is weg in de app");
  console.log("  ok  verwijderen en back-up");
  console.log("\nAlle tests voor hartslag bij kracht geslaagd.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
