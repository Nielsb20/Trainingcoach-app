"use strict";
/** Bewegen buiten je trainingen om, uit de hartslag van de hele dag. */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/dagactiviteit-selftest";
process.env.PORT = "3994";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const { buildBackup } = require("../lib/backup");

const vandaag = calc.todayStr();
const middernacht = new Date(`${vandaag}T00:00:00`).getTime();
const om = (uur, min = 0) => middernacht + (uur * 60 + min) * 60000;
const api = async (pad, method = "GET", body) =>
  (await fetch(`http://127.0.0.1:3994/api${pad}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) })).json();
/** Een dag in rust, met op de genoemde stukken [van, tot, bpm] een andere hartslag. */
const dag = (stukken, tot = om(24) - 60000) => {
  const uit = [];
  for (let t = om(0); t <= tot; t += 120000) uit.push([t, stukken.find(([a, b]) => t >= a && t < b)?.[2] ?? 62]);
  return uit;
};
const stuur = (m) => api("/workout-logs/hartslag-dag", "POST", { metingen: m });
const nu = async () => (await api("/dagactiviteit?dagen=1")).dagen[0];

(async () => {
  require("../server");
  await new Promise((r) => setTimeout(r, 400));

  const klussen = [om(13), om(15), 104];
  await stuur(dag([klussen]));
  assert.deepStrictEqual(await api("/dagactiviteit"), { grens: null, dagen: [] }, "zonder maximale hartslag valt er niets te rekenen");
  db.prepare("INSERT INTO profile (id, max_hr, resting_hr) VALUES (1, 185, 50) ON CONFLICT(id) DO UPDATE SET max_hr = 185, resting_hr = 50").run();

  let d = await nu();
  assert.deepStrictEqual([d.minuten, d.periodes.length, d.periodes[0].begin, d.periodes[0].hartslag], [120, 1, om(13), 104]);
  const alsWandeling = calc.computeSessionTSS({ duration_min: 120, avg_hr: 104 }, null, calc.computeHrZones(185, 50)).tss;
  assert.strictEqual(d.punten, alsWandeling, "dezelfde punten als een wandeling met die hartslag");
  console.log("  ok  twee uur klussen telt als twee uur wandelen op die hartslag");

  await stuur(dag([klussen, [om(9), om(9, 6), 120], [om(10), om(11), 85], [om(13, 30), om(13, 34), 70]]));
  d = await nu();
  assert.deepStrictEqual([d.periodes.length, d.minuten], [1, 120], "traplopen en licht verhoogd tellen niet, even pauze breekt niet af");
  assert.ok(db.prepare("SELECT length(metingen_json) AS n FROM dag_hartslag").get().n < 2500, "metingen in rust worden niet bewaard");
  await stuur(dag([], om(8)));
  assert.strictEqual((await nu()).minuten, 120, "een halve dag nog eens sturen wist niets");
  console.log("  ok  alleen langere periodes, en nog eens ophalen is veilig");

  // Een rit van 16 tot 17 uur, die pas later uit Strava komt.
  await stuur(dag([klussen, [om(16), om(17), 145]]));
  assert.strictEqual((await nu()).periodes.length, 2);
  db.prepare("INSERT INTO cardio_logs (id, date, type, duration_min, started_at) VALUES ('rit', ?, 'Fietsen', 60, ?)").run(vandaag, om(16));
  assert.strictEqual((await nu()).minuten, 120, "de rit telt niet dubbel");
  db.prepare("UPDATE cardio_logs SET started_at = NULL").run();
  d = await nu();
  assert.deepStrictEqual(d.periodes.map((p) => p.begin), [om(13)], "zonder tijdstip gaat het zwaarste stuk van die duur eruit");
  await api("/workout-logs", "POST", { id: "k", date: vandaag, exercises: [], durationMin: 60, startedAt: om(13) });
  d = await nu();
  assert.ok(d.periodes[0].begin > om(14) && d.minuten < 60, "kracht met de klok aan telt ook niet dubbel");
  console.log("  ok  trainingen vallen eruit, met en zonder tijdstip");

  const kopie = buildBackup();
  await api("/import", "POST", kopie);
  assert.deepStrictEqual(await nu(), d, "en het staat in de back-up");
  console.log("  ok  back-up en herstel");

  console.log("\nDagactiviteit: alles goed.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
