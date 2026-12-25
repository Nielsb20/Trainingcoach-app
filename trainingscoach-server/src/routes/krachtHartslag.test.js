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

  // Garmin: elke twee minuten een meting, de hele dag door.
  const start = new Date(`${vandaag}T06:00:00`).getTime();
  const dag = (tot) => Array.from({ length: 200 }, (_, i) => [start - 3600000 + i * 120000, null])
    .map(([t]) => [t, t > tot ? null : t >= start && t <= start + 40 * 60000 ? 130 : 60]);
  const stuur = async (m) => (await (await api("/workout-logs/hartslag-dag", "POST", { metingen: m })).json()).trainingen;
  await training("klok", { timeOfDay: "ochtend", durationMin: 40, startedAt: start });
  await training("zonder", { timeOfDay: "avond", durationMin: 40 });
  assert.strictEqual(await stuur(dag(start + 4 * 60000)), 0, "nog maar net gesynchroniseerd");
  assert.strictEqual(await stuur(dag(start + 20 * 60000)), 1);
  assert.strictEqual(hartslagPerTraining().get("klok").duurMin, 20);
  assert.strictEqual(await stuur(dag(Infinity)), 1, "de rest komt later");
  m = hartslagPerTraining();
  assert.deepStrictEqual([m.get("klok").gemiddeld, m.get("klok").duurMin], [130, 40], "alleen de training, niet de rest van de dag");
  assert.ok(!m.has("zonder"), "zonder klok is niet bekend wanneer het was");
  await training("ble", { timeOfDay: "avond", durationMin: 30, startedAt: start });
  await opname("band", 30, 170, { workoutLogId: "ble" });
  await stuur(dag(Infinity));
  assert.strictEqual(hartslagPerTraining().get("ble").max, 170, "de opname van de band is preciezer en blijft staan");
  assert.strictEqual(await stuur("onzin"), 0);
  console.log("  ok  de hartslag die Garmin de hele dag bijhoudt");

  // Een activiteit die je in Garmin aanzette, naast de klok in de app.
  const laat = start + 5 * 3600000;
  await opname("garmin-act-1", 45, 155, { timeOfDay: "ochtend", startedAt: start - 3 * 60000 });
  await opname("garmin-act-2", 45, 165, { timeOfDay: "ochtend", startedAt: laat });
  m = hartslagPerTraining();
  assert.strictEqual(m.get("klok").max, 155, "vervangt de grove dagreeks, op tijdstip en niet op duur");
  await stuur(dag(Infinity));
  assert.strictEqual(hartslagPerTraining().get("klok").max, 155, "en de dagreeks komt er niet weer overheen");
  await training("laat", { timeOfDay: "middag", durationMin: 20, startedAt: laat + 60000 });
  assert.strictEqual(hartslagPerTraining().get("laat").max, 165, "later gelogd dan opgehaald");
  console.log("  ok  een Garmin-activiteit bij de training van dat tijdstip");

  assert.strictEqual((await opname("kort", 0, 100)).status, 400);
  assert.strictEqual((await opname("x", 5, 100, { date: "gisteren" })).status, 400);
  assert.strictEqual((await api("/workout-logs/hartslag", "POST", { id: "y", date: vandaag, metingen: [[0, 0], [90, 999], "z"] })).status, 400);
  console.log("  ok  onzin wordt geweigerd");
  console.log("\nAlle tests voor hartslag bij kracht geslaagd.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
