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

  console.log("\nelke rit rekent met de FTP van die dag, en de geschiedenis gaat mee in de back-up");
  const vandaag = require("../lib/calculations").todayStr();
  const { vormOp } = require("../lib/vorm");
  const { buildCoachPayload } = require("./coach");
  const api = async (pad, opties) => (await fetch(`http://127.0.0.1:3977/api${pad}`, opties)).json();
  const zetProfiel = async (profile) => (await api("/schema", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ days: [], cardioDays: [], profile }),
  })).profile;
  db.prepare("UPDATE profile SET ftp = 200 WHERE id = 1").run(); // een FTP van voor de geschiedenis
  db.prepare("UPDATE cardio_logs SET avg_power = 200 WHERE id = 'c1'").run();
  db.prepare("INSERT INTO cardio_logs (id, date, type, duration_min, avg_power) VALUES ('c2', ?, 'Fietsen', 60, 250)").run(vandaag);

  let p = await zetProfiel({ ftp: 200 });
  assert.deepStrictEqual([p.ftpBevestigdOp, p.ftpHistorie], [null, []], "niets veranderd: niets te noteren");
  assert.strictEqual((await zetProfiel({ ftp: 200, ftpBevestigdOp: "2026-08-01" })).ftpBevestigdOp, "2026-08-01");
  assert.strictEqual((await zetProfiel({ ftp: 200, ftpBevestigdOp: "2026-07-01" })).ftpBevestigdOp, "2026-08-01", "de nieuwste wint");

  await zetProfiel({ ftp: null }); // leeggemaakt en half getypt
  await zetProfiel({ ftp: 25 });
  p = await zetProfiel({ ftp: 250 });
  const historie = [{ datum: "", ftp: 200 }, { datum: vandaag, ftp: 250 }];
  assert.deepStrictEqual([p.ftpBevestigdOp, p.ftpHistorie], [vandaag, historie]);
  assert.deepStrictEqual((await zetProfiel({ ftp: 200 })).ftpHistorie, [historie[0]], "dezelfde dag terug: geen wijziging");
  await zetProfiel({ ftp: 250 });

  // Anderhalf uur op de FTP van toen is 150 punten, een uur op die van nu 100.
  const punten = (datum) => vormOp().reeks.find((d) => d.date === datum).tss;
  assert.deepStrictEqual([punten("2026-08-02"), punten(vandaag)], [150, 100]);
  assert.strictEqual((await api("/sessions/c1")).berekend.tss, 150);
  assert.strictEqual((await api("/sessions/c2")).berekend.tss, 100);
  const coachZiet = buildCoachPayload();
  assert.strictEqual(coachZiet.recenteCardio.find((c) => c.datum === "2026-08-02").tss, 150);
  assert.strictEqual(coachZiet.vermogen.ftpBevestigdOp, vandaag);

  // Na de back-up verandert de FTP nog eens; terugzetten haalt de oude lijst terug.
  const metHistorie = buildBackup();
  assert.deepStrictEqual((await zetProfiel({ ftp: 300 })).ftpHistorie, [historie[0], { datum: vandaag, ftp: 300 }]);
  const regels = tel("ftp_historie");
  assert.strictEqual((await stuur(JSON.stringify(metHistorie))).status, 200);
  p = (await api("/schema")).profile;
  assert.deepStrictEqual([p.ftp, p.ftpBevestigdOp, p.ftpHistorie], [250, vandaag, historie]);
  assert.strictEqual(tel("ftp_historie"), regels + 2, "de lijst van ervoor blijft bewaard");
  delete metHistorie.schema.profile.ftpBevestigdOp;
  delete metHistorie.schema.profile.ftpHistorie;
  assert.strictEqual((await stuur(JSON.stringify(metHistorie))).status, 200, "een back-up van voor de geschiedenis");
  p = (await api("/schema")).profile;
  assert.deepStrictEqual([p.ftp, p.ftpBevestigdOp, p.ftpHistorie], [250, null, []]);
  assert.strictEqual(tel("ftp_historie"), regels + 2, "ook dan gaat er niets verloren");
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
