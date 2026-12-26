"use strict";
/** Een week zonder training blijft in de zoneverdeling staan, als lege week. */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/zoneweken-selftest";
process.env.PORT = "3990";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");

const dag = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return calc.toDateStr(d);
};

(async () => {
  require("../server");
  await new Promise((r) => setTimeout(r, 400));
  const haal = async () => (await fetch("http://127.0.0.1:3990/api/analysis/zones?weeks=4")).json();

  db.prepare("INSERT OR IGNORE INTO profile (id) VALUES (1)").run();
  db.prepare("UPDATE profile SET max_hr = 190, resting_hr = 52 WHERE id = 1").run();
  assert.strictEqual((await haal()).available, false, "lege weken zijn nog geen gegevens");

  const rit = db.prepare("INSERT INTO cardio_logs (id, date, type, duration_min, hr_histogram_json) VALUES (?, ?, 'Fietsen', 60, ?)");
  rit.run("nu", dag(0), JSON.stringify({ 140: 3600 }));
  rit.run("toen", dag(-14), JSON.stringify({ 140: 1800 }));
  const r = await haal();
  assert.deepStrictEqual(r.weken.map((w) => w.totaalMinuten), [0, 30, 0, 60]);
  assert.ok(r.weken.every((w) => new Date(w.eersteDag + "T00:00:00").getDay() === 1), "elke week begint op maandag");
  console.log("  ok  weken zonder training blijven zichtbaar");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
