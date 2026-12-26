"use strict";
/** Cardio die je ongepland deed hoort in de planning, maar nooit dubbel. */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/extracardio-selftest";
process.env.PORT = "3991";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");

const dag = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return calc.toDateStr(d);
};
const log = db.prepare("INSERT INTO cardio_logs (id, date, type, duration_min, distance_km) VALUES (?, ?, ?, ?, ?)");

(async () => {
  require("../server");
  await new Promise((r) => setTimeout(r, 400));

  log.run("wandeling", dag(-1), "Wandelen", 37, 3.1);
  log.run("rit", dag(-1), "Fietsen", 60, 25);
  log.run("tocht", dag(-2), "Fietsen", 400, 200);
  log.run("oud", dag(-9), "Wandelen", 30, 2);
  db.prepare("INSERT INTO planned_sessions (id, date, type, description, discipline, status) VALUES ('p', ?, 'Fietsen', 'Duurrit', 'cardio', 'gepland')").run(dag(-1));
  db.prepare("INSERT INTO events (id, name, date, type) VALUES ('e', 'Tocht', ?, 'Wielerevenement')").run(dag(-2));

  const r = await (await fetch(`http://127.0.0.1:3991/api/planned?from=${dag(-7)}&to=${dag(0)}`)).json();
  assert.strictEqual(r.plans[0].sessie.id, "rit");
  assert.deepStrictEqual(r.extraCardio.map((c) => c.id), ["wandeling"], "de geplande rit en het evenement staan er al");
  assert.strictEqual(r.extraCardio[0].distanceKm, 3.1);
  console.log("  ok  een extra wandeling staat in de planning, een geplande rit niet dubbel");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
