"use strict";
/**
 * Een rit die in de app zelf op de slimme trainer is gereden.
 *
 * Die komt niet uit Strava, dus alles wat een import normaal meebrengt moet
 * hier uit de secondedata komen. En neemt een horloge dezelfde training op, dan
 * mag hij niet dubbel in de trainingsbelasting terechtkomen.
 */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/trainer-ride-test";
process.env.PORT = "3998";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });

const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const strava = require("../lib/strava");
const { importActivity } = require("./strava");

const today = calc.todayStr();
const URL_ = "http://127.0.0.1:3998/api";
const post = (path, body) =>
  fetch(URL_ + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Een uur: afwisselend 5 minuten 250 W en 5 minuten 150 W, zonder hartslag.
const samples = Array.from({ length: 3601 }, (_, t) => [t, Math.floor(t / 300) % 2 ? 150 : 250, 88, null]);
const rit = { id: "rit-1", date: today, timeOfDay: "avond", name: "Intervallen", samples, totalSeconds: 3900 };

const addPlan = (id, date) =>
  db.prepare("INSERT INTO planned_sessions (id,date,type,description,status,discipline) VALUES (?,?,'Fietsen','x','gepland','cardio')")
    .run(id, date);
const rows = () => db.prepare("SELECT * FROM cardio_logs ORDER BY id").all();

// Strava zelf nadoen: alleen het netwerk is nep, de importroute is de echte.
function stravaReturns(activity, streams) {
  db.prepare("UPDATE strava_tokens SET access_token='x', refresh_token='y', expires_at=9999999999 WHERE id=1").run();
  const real = global.fetch;
  global.fetch = async (url, ...rest) => {
    if (!String(url).includes("strava.com")) return real(url, ...rest);
    const body = String(url).includes("/streams") ? streams : activity;
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return () => { global.fetch = real; };
}

(async () => {
  require("../server");
  await new Promise((r) => setTimeout(r, 400));

  console.log("een trainerrit wordt een volwaardige sessie");
  const morgen = new Date();
  morgen.setDate(morgen.getDate() + 1);
  addPlan("plan-morgen", calc.toDateStr(morgen));
  const res = await post("/cardio-logs/trainerrit", { ...rit, planId: "plan-morgen" });
  assert.strictEqual(res.status, 201, await res.clone().text());
  const row = rows()[0];
  assert.strictEqual(row.duration_min, 60);
  assert.strictEqual(row.total_duration_min, 65);
  assert.ok(Math.abs(row.avg_power - 200) <= 1, `gemiddeld ${row.avg_power}`);
  assert.ok(row.weighted_avg_power > 205, "genormaliseerd vermogen ligt boven het gemiddelde bij intervallen");
  assert.strictEqual(row.avg_cadence, 88);
  assert.strictEqual(row.avg_hr, null, "geen hartslagmeter is geen hartslag van nul");
  assert.strictEqual(row.hr_histogram_json, null);
  assert.strictEqual(JSON.parse(row.power_curve_json)[300], 250);
  assert.strictEqual(calc.histogramTotalSeconds(JSON.parse(row.power_histogram_json)), 3600);
  assert.strictEqual(row.sub_type, "indoor");
  console.log("  ok  gemiddelden, vermogenscurve en histogram uit de secondedata");

  const plan = db.prepare("SELECT * FROM planned_sessions WHERE id='plan-morgen'").get();
  assert.strictEqual(plan.status, "gedaan");
  assert.strictEqual(plan.completed_cardio_log_id, "rit-1");
  console.log("  ok  de gestarte training is afgevinkt, ook al stond die op morgen");

  assert.strictEqual((await post("/cardio-logs/trainerrit", rit)).status, 200);
  assert.strictEqual(rows().length, 1);
  console.log("  ok  twee keer versturen geeft geen dubbele rit");

  console.log("\nonbruikbare invoer wordt geweigerd");
  for (const [wat, slecht] of [
    ["geen metingen", { samples: undefined }],
    ["te kort", { samples: samples.slice(0, 30) }],
    ["tijd loopt terug", { samples: [...samples.slice(0, 100), [5, 200, 90, null]] }],
    ["geen datum", { date: "gisteren" }],
  ]) {
    const r = await post("/cardio-logs/trainerrit", { ...rit, id: "slecht", ...slecht });
    assert.strictEqual(r.status, 400, wat);
  }
  assert.strictEqual(rows().length, 1);
  console.log("  ok  400 met uitleg, en er wordt niets opgeslagen");

  console.log("\nhet horloge nam dezelfde training op");
  const time = Array.from({ length: 3841 }, (_, t) => t);
  const activity = {
    id: 77, sport_type: "Ride", trainer: true, start_date_local: `${today}T19:00:00Z`,
    moving_time: 3840, elapsed_time: 3840, distance: 0, average_heartrate: 142, max_heartrate: 165,
  };
  let restore = stravaReturns(activity, { time: { data: time }, heartrate: { data: time.map(() => 142) } });
  let result = await importActivity(77);
  restore();
  assert.ok(result.skipped);
  assert.strictEqual(rows().length, 1, "één training, één rij");
  assert.strictEqual(rows()[0].id, "rit-1");
  assert.strictEqual(rows()[0].avg_hr, 142, "de hartslag van het horloge vult het gat");
  assert.ok(rows()[0].hr_histogram_json);
  assert.ok(Math.abs(rows()[0].avg_power - 200) <= 1, "het vermogen blijft van de trainer");
  assert.ok(strava.wasImported(77), "de volgende sync haalt hem niet opnieuw op");
  console.log("  ok  geen dubbele rit, wel de hartslag erbij");

  console.log("\neen buitenrit van dezelfde duur op dezelfde dag");
  restore = stravaReturns({ ...activity, id: 78, trainer: false, distance: 31000, moving_time: 3600, elapsed_time: 3600, map: { summary_polyline: "_p~iF~ps|U" } }, {});
  result = await importActivity(78);
  restore();
  assert.ok(result.imported);
  assert.deepStrictEqual(rows().map((r) => r.id), ["rit-1", "strava-78"]);
  console.log("  ok  staat ernaast en wist de trainerrit niet");

  console.log("\nde route voor de startpagina");
  const route = async () => (await (await fetch(URL_ + "/cardio-logs/strava-78/profile")).json()).route;
  assert.strictEqual(await route(), "_p~iF~ps|U");
  // Een rit van vóór deze kolom krijgt hem bij de volgende synchronisatie.
  db.prepare("UPDATE cardio_logs SET route_polyline = NULL WHERE id = 'strava-78'").run();
  restore = stravaReturns([{ id: 78, start_date: "2026-08-01T07:30:00Z", map: { summary_polyline: "_p~iF~ps|U" } }]);
  db.prepare("UPDATE cardio_logs SET started_at = NULL WHERE id = 'strava-78'").run();
  assert.strictEqual((await (await post("/strava/sync")).json()).skipped, 1);
  restore();
  assert.strictEqual(await route(), "_p~iF~ps|U");
  assert.strictEqual(db.prepare("SELECT started_at FROM cardio_logs WHERE id = 'strava-78'").get().started_at, Date.UTC(2026, 7, 1, 7, 30));
  assert.strictEqual((await (await fetch(URL_ + "/sessions/strava-78")).json()).route, "_p~iF~ps|U", "ook in de analyse");
  console.log("  ok  komt mee bij de import, en wordt aangevuld bij oudere ritten");

  console.log("\nback-up en herstel");
  await post("/workout-logs", { id: "kracht-1", date: today, rpe: 7, durationMin: 52, exercises: [{ name: "Squat", sets: [{ weight: 80, reps: 5 }] }] });
  const backup = await (await fetch(URL_ + "/export")).json();
  const before = rows().find((r) => r.id === "rit-1");
  assert.ok((await post("/import", backup)).ok);
  const after = rows().find((r) => r.id === "rit-1");
  for (const col of ["power_curve_json", "power_histogram_json", "hr_histogram_json", "sub_type", "surface", "source", "avg_power"]) {
    assert.strictEqual(after[col], before[col], `${col} gaat verloren bij herstel`);
  }
  const kracht = db.prepare("SELECT rpe, duration_min FROM workout_logs WHERE id = 'kracht-1'").get();
  assert.deepStrictEqual(kracht, { rpe: 7, duration_min: 52 }, "duur en RPE van een krachttraining gaan verloren bij herstel");
  console.log("  ok  een trainerrit komt compleet terug; er is geen Strava om hem opnieuw op te halen");

  console.log("\nAlle tests voor trainerritten geslaagd.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
