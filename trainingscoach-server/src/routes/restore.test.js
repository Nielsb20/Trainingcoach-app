"use strict";
/**
 * Een back-up die je niet kunt terugzetten is er geen.
 *
 * Drie dingen gingen mis: een verkeerd of leeg bestand wiste alles, een
 * back-up boven de tien megabyte werd geweigerd, en planning en herstel zaten
 * er niet in. Daarom gaat deze test door de echte server heen.
 */
const assert = require("node:assert");
const fs = require("node:fs");

const DATA_DIR = "/tmp/restore-selftest";
fs.rmSync(DATA_DIR, { recursive: true, force: true });
process.env.DATA_DIR = DATA_DIR;
process.env.PORT = "3977";
require("../server");
const { db } = require("../db/db");
const { buildBackup } = require("../lib/backup");

const stuur = async (body, type = "application/json") => {
  const res = await fetch("http://127.0.0.1:3977/api/import", { method: "POST", headers: { "Content-Type": type }, body });
  return { status: res.status, data: await res.json() };
};
const tel = (tabel) => db.prepare(`SELECT COUNT(*) c FROM ${tabel}`).get().c;

(async () => {
  db.exec(`
    INSERT INTO schema_days (id, name, sort_order) VALUES ('d1', 'Dag A', 0);
    INSERT INTO workout_logs (id, date, day_name) VALUES ('w1', '2026-08-01', 'Dag A');
    INSERT INTO cardio_logs (id, date, type, duration_min, gear_id, route_polyline) VALUES ('c1', '2026-08-02', 'Fietsen', 90, 'b1', 'abc');
    INSERT INTO planned_sessions (id, date, type, description, status, completed_cardio_log_id, locked)
      VALUES ('p1', '2026-08-02', 'Fietsen', 'duurrit', 'gedaan', 'c1', 1);
    INSERT INTO wellness_logs (date, hrv_ms) VALUES ('2026-08-02', 61);
    INSERT INTO coach_history (id, date, trigger_type, blokplan_json) VALUES ('co1', '2026-08-02', 'wekelijks', '{"weken":[]}');
  `);
  db.prepare("INSERT INTO strava_uploads (cardio_log_id, tcx_gz) VALUES ('c1', ?)").run(Buffer.from([1, 2, 255]));
  db.prepare("INSERT OR REPLACE INTO strava_tokens (id, access_token, refresh_token, expires_at) VALUES (1, 'geheim-a', 'geheim-r', 1)").run();
  const backup = JSON.stringify(buildBackup());

  console.log("een leeg of verkeerd bestand verandert niets");
  for (const [body, type] of [["x", "text/plain"], ["{}", undefined], ['{"schema":{}}', undefined]]) {
    assert.strictEqual((await stuur(body, type)).status, 400);
  }
  assert.strictEqual(tel("workout_logs"), 1);
  assert.strictEqual(tel("cardio_logs"), 1);
  console.log("  ok  geweigerd, alles staat er nog");

  console.log("\nde Strava-sleutels gaan niet mee");
  assert.ok(!backup.includes("geheim-"));
  console.log("  ok");

  console.log("\nalles komt terug");
  db.exec("DELETE FROM planned_sessions; DELETE FROM wellness_logs; DELETE FROM coach_history; DELETE FROM cardio_logs; DELETE FROM strava_uploads;");
  const terug = await stuur(backup);
  assert.strictEqual(terug.status, 200, JSON.stringify(terug.data));
  const plan = db.prepare("SELECT * FROM planned_sessions").get();
  assert.deepStrictEqual([plan.status, plan.completed_cardio_log_id, plan.locked], ["gedaan", "c1", 1]);
  assert.strictEqual(db.prepare("SELECT hrv_ms FROM wellness_logs").get().hrv_ms, 61);
  const coach = db.prepare("SELECT * FROM coach_history").get();
  assert.deepStrictEqual([coach.trigger_type, coach.blokplan_json], ["wekelijks", '{"weken":[]}']);
  const rit = db.prepare("SELECT * FROM cardio_logs").get();
  assert.deepStrictEqual([rit.gear_id, rit.route_polyline], ["b1", "abc"]);
  assert.deepStrictEqual([...db.prepare("SELECT tcx_gz FROM strava_uploads").get().tcx_gz], [1, 2, 255]);
  assert.ok(fs.existsSync(`${DATA_DIR}/backups/${terug.data.vorigeStand}`), "de stand van ervoor hoort bewaard te zijn");
  console.log("  ok  planning, herstel, blokplan, fiets, route en wachtende upload");

  console.log("\neen oude back-up zonder planning laat de planning staan");
  const oud = JSON.parse(backup);
  delete oud.tabellen;
  assert.strictEqual((await stuur(JSON.stringify(oud))).status, 200);
  assert.strictEqual(tel("planned_sessions"), 1);
  console.log("  ok");

  console.log("\neen back-up van meer dan tien megabyte gaat er ook in");
  const groot = JSON.parse(backup);
  groot.cardioLogs[0].notes = "x".repeat(12e6);
  assert.strictEqual((await stuur(JSON.stringify(groot))).status, 200);
  console.log("  ok");

  console.log("\nAlle hersteltests geslaagd.");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
