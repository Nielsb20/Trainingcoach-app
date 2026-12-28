"use strict";
/**
 * Zonder vermogensmeter schat Strava het vermogen. Zo'n schatting mag niet
 * voorgaan op wat wel gemeten is.
 */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/geschat-vermogen-test";
require("node:fs").rmSync("/tmp/geschat-vermogen-test", { recursive: true, force: true });
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("./calculations");
const strava = require("./strava");
const { ftpSchatting } = require("./vermogen");
const { insertSession } = require("../routes/strava");

console.log("geschat vermogen van Strava");

const zones = calc.computeHrZones(190, 50);
const rit = { type: "Fietsen", duration_min: 60, avg_power: 200, avg_hr: 120 };
const tss = (extra) => calc.computeSessionTSS({ ...rit, ...extra }, 200, zones);
assert.strictEqual(tss({}).method, "vermogen", "onbekend blijft tellen zoals het was");
assert.strictEqual(tss({ power_estimated: 0 }).tss, 100);
assert.strictEqual(tss({ power_estimated: 1 }).method, "hartslag (schatting)");
assert.deepStrictEqual(tss({ power_estimated: 1, avg_hr: null }), { tss: 100, intensityFactor: 1, method: "vermogen (schatting)" });
assert.strictEqual(calc.computeSessionTSS({ ...rit, type: "Hardlopen", distance_km: 12, power_estimated: 1 }, 200, zones, 300).method, "tempo");
console.log("  ok  hartslag gaat voor, zonder hartslag blijft de rit meetellen");

const vandaag = calc.todayStr();
const activiteit = (id, extra) => ({
  id, sport_type: "Ride", start_date: `${vandaag}T08:00:00Z`, start_date_local: `${vandaag}T09:00:00Z`,
  distance: 30000, moving_time: 3600, average_watts: 180, ...extra,
});
assert.strictEqual(strava.stravaToSession(activiteit(1, { device_watts: false })).power_estimated, 1);
assert.strictEqual(strava.stravaToSession(activiteit(1, { device_watts: true })).power_estimated, 0);
assert.strictEqual(strava.stravaToSession(activiteit(1, {})).power_estimated, null);
assert.strictEqual(strava.stravaToSession(activiteit(1, { device_watts: false, average_watts: undefined })).power_estimated, null);
insertSession(strava.stravaToSession(activiteit(1, { device_watts: false })), "strava_sync");
const bron = (id) => db.prepare("SELECT power_estimated AS g FROM cardio_logs WHERE id = ?").get(id).g;
assert.strictEqual(bron("strava-1"), 1);
console.log("  ok  de import bewaart het");

db.prepare("UPDATE profile SET ftp = 200, max_hr = 190, resting_hr = 50 WHERE id = 1").run();
const curve = db.prepare("INSERT INTO cardio_logs (id, date, type, duration_min, avg_power, power_curve_json, power_estimated) VALUES (?, ?, 'Fietsen', 60, 250, '{\"1200\":260}', ?)");
curve.run("schatting", vandaag, 1);
assert.strictEqual(ftpSchatting(), null, "uit een schatting volgt geen FTP");
curve.run("meter", vandaag, 0);
assert.strictEqual(ftpSchatting().ftp, 247);
console.log("  ok  je FTP komt alleen uit gemeten vermogen");

(async () => {
  const voeg = db.prepare("INSERT INTO cardio_logs (id, date, type, duration_min, distance_km, avg_power, source) VALUES (?, ?, 'Fietsen', ?, ?, 150, ?)");
  voeg.run("strava-2", "2026-05-01", 60, 30, "strava_sync");
  voeg.run("archief", "2026-05-02", 60, 30, "csv_import");
  voeg.run("tweeling-a", "2026-05-03", 60, 30, "csv_import");
  voeg.run("tweeling-b", "2026-05-03", 60, 30, "csv_import");
  voeg.run("trainer", "2026-05-04", 60, 30, "trainer");
  const op = (id, dag, device) => activiteit(id, { start_date_local: `${dag}T09:00:00Z`, device_watts: device });
  const lijst = [op(2, "2026-05-01", true), op(3, "2026-05-02", false), op(4, "2026-05-03", false), op(5, "2026-05-04", false)];

  await assert.rejects(strava.vulVermogenBron({ haalActiviteiten: async () => { throw new Error("rate limit"); } }));
  assert.strictEqual(await strava.vulVermogenBron({ haalActiviteiten: async () => lijst }), 2);
  assert.deepStrictEqual(["strava-2", "archief", "tweeling-a", "tweeling-b", "trainer"].map(bron), [0, 1, null, null, null]);
  assert.strictEqual(await strava.vulVermogenBron({ haalActiviteiten: async () => assert.fail("maar één keer") }), 0);
  console.log("  ok  bestaande ritten worden één keer nagevraagd, twijfelgevallen blijven onbekend");
})();
