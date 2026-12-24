"use strict";
/** De hartslag van een band bij de training die je in de app logde. */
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
const api = (pad, method = "GET", body) =>
  fetch(`http://127.0.0.1:3995/api${pad}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
/** Elke vijf tellen een meting: de eerste helft 100, de tweede helft `hoog`. */
const metingen = (minuten, hoog) =>
  Array.from({ length: minuten * 12 + 1 }, (_, i) => [i * 5, i < minuten * 6 ? 100 : hoog]);
const opname = (id, minuten, hoog, extra) =>
  api("/workout-logs/hartslag", "POST", { id, date: vandaag, metingen: metingen(minuten, hoog), ...extra });
const training = (id, extra) => api("/workout-logs", "POST", { id, date: vandaag, exercises: [], ...extra });

(async () => {
  require("../server");
  await new Promise((r) => setTimeout(r, 400));

  await opname("los", 50, 140, { timeOfDay: "ochtend" });
  assert.strictEqual(hartslagPerTraining().size, 0, "nog niets gelogd om hem aan te hangen");
  await training("a", { timeOfDay: "ochtend", durationMin: 48 });
  const [t] = await (await api("/workout-logs")).json();
  assert.deepStrictEqual([t.hartslag.gemiddeld, t.hartslag.max, t.hartslag.duurMin], [120, 140, 50]);
  assert.deepStrictEqual([t.hartslag.verloop[0].gemHartslag, t.hartslag.verloop.at(-1).gemHartslag], [100, 140]);
  const plan = await (await api(`/planned?from=${vandaag}&to=${vandaag}`)).json();
  assert.strictEqual(plan.krachttrainingen[0].avgHr, 120);
  assert.strictEqual(buildCoachPayload().recenteKrachttrainingen[0].gem_hartslag, 120);
  console.log("  ok  opgenomen op de laptop, gelogd op de telefoon");

  await training("b", { timeOfDay: "ochtend", durationMin: 50 });
  await opname("vast", 30, 160, { timeOfDay: "avond", workoutLogId: "b" });
  let m = hartslagPerTraining();
  assert.deepStrictEqual([m.get("a").max, m.get("b").max], [140, 160], "een vaste koppeling gaat voor dag en duur");
  await opname("vast", 31, 150, { workoutLogId: "b" });
  assert.strictEqual(hartslagPerTraining().get("b").max, 150, "nog eens sturen geeft geen tweede opname");
  assert.strictEqual(buildBackup().tabellen.kracht_opnames.length, 2);
  await api("/workout-logs/b", "DELETE");
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM kracht_opnames").get().n, 1, "de opname gaat met de training mee weg");
  console.log("  ok  opgenomen en gelogd op hetzelfde apparaat");

  assert.strictEqual((await opname("kort", 0, 100)).status, 400);
  assert.strictEqual((await opname("x", 5, 100, { date: "gisteren" })).status, 400);
  assert.strictEqual((await api("/workout-logs/hartslag", "POST", { id: "y", date: vandaag, metingen: [[0, 0], [90, 999], "z"] })).status, 400);
  console.log("  ok  onzin wordt geweigerd");
  console.log("\nAlle tests voor hartslag bij kracht geslaagd.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
