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
const { plusDagen } = require("../lib/vormVooruit");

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
  const alsUur = calc.computeSessionTSS({ duration_min: 60, avg_hr: 104 }, null, calc.computeHrZones(185, 50)).tss;
  assert.strictEqual(d.volledig, alsWandeling, "dezelfde punten als een wandeling met die hartslag");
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

  // Meetellen in je vorm.
  const { vormOp } = require("../lib/vorm");
  const actiefNu = () => vormOp().reeks.at(-1).actief;
  db.prepare("DELETE FROM cardio_logs").run();
  db.prepare("DELETE FROM workout_logs").run();
  db.prepare("DELETE FROM dag_hartslag").run();
  await stuur(dag([klussen, [om(17), om(18), 104]]));
  d = await nu();
  assert.deepStrictEqual([d.keuze, d.volledig, d.punten, d.controleren], [null, alsWandeling + alsUur, Math.round((alsWandeling + alsUur) / 2), false]);
  assert.strictEqual(actiefNu(), d.punten, "standaard telt de helft");
  assert.ok(vormOp().training < 0 && vormOp(vandaag, { voorTraining: true }) === null, "maar niet in de vorm waarmee je aan een training van die dag begon");
  assert.strictEqual((await api(`/dagactiviteit/${vandaag}`, "PUT", { keuze: "zwaar" })).punten, Math.round(d.volledig * 0.75));
  assert.strictEqual(actiefNu(), Math.round(d.volledig * 0.75), "je keuze werkt meteen door");
  assert.ok((await api(`/dagactiviteit/${vandaag}`, "PUT", { keuze: "loodzwaar" })).error);
  await api(`/dagactiviteit/${vandaag}`, "PUT", { keuze: null });
  console.log("  ok  telt half mee in je vorm, of wat je zelf kiest");

  const nacht = (n, hr) => db.prepare("INSERT OR REPLACE INTO wellness_logs (date, sleeping_hr) VALUES (?, ?)").run(plusDagen(vandaag, -n), hr);
  for (let n = 1; n <= 10; n += 1) nacht(n, 50);
  nacht(0, 54);
  assert.strictEqual((await nu()).controleren, false, "een beetje hoger is gewoon");
  nacht(0, 57);
  d = await nu();
  assert.deepStrictEqual([d.controleren, d.punten], [true, 0], "na een onrustige nacht eerst vragen");
  assert.strictEqual((await api(`/dagactiviteit/${vandaag}`, "PUT", { keuze: "gewoon" })).controleren, false);
  assert.ok(actiefNu() > 0);
  await api(`/dagactiviteit/${vandaag}`, "PUT", { keuze: null });
  console.log("  ok  bij een verhoogde nachthartslag telt het pas na je antwoord");

  const { id } = await api(`/dagactiviteit/${vandaag}/wandeling`, "POST", { begin: om(13), eind: om(18) });
  const wandeling = db.prepare("SELECT * FROM cardio_logs WHERE id = ?").get(id);
  assert.deepStrictEqual([wandeling.type, wandeling.duration_min, wandeling.total_duration_min, wandeling.avg_hr], ["Wandelen", 180, 300, 104]);
  assert.strictEqual((await nu()).minuten, 0, "en staat niet ook nog bij actief overdag");
  assert.strictEqual(vormOp().reeks.at(-1).tss, calc.computeSessionTSS({ duration_min: 180, avg_hr: 104 }, null, calc.computeHrZones(185, 50)).tss, "een wandeling telt volledig");
  assert.ok((await api(`/dagactiviteit/${vandaag}/wandeling`, "POST", { begin: om(13), eind: om(18) })).error, "niet twee keer");
  await fetch(`http://127.0.0.1:3994/api/cardio-logs/${id}`, { method: "DELETE" });
  assert.strictEqual((await nu()).minuten, 180, "verwijderen draait het terug");
  await api(`/dagactiviteit/${vandaag}`, "PUT", { keuze: "licht" });
  d = await nu();
  console.log("  ok  er een wandeling van maken, en terug");

  const { weekGrens } = require("../lib/planBelasting");
  const ritten = Array.from({ length: 60 }, (_, i) => ({ date: plusDagen(vandaag, -i), duration_min: 30, avg_power: 100 }));
  const reeks = calc.computeTrainingLoadSeries(ritten, 200, null);
  const metActief = calc.computeTrainingLoadSeries(ritten, 200, null, null, { dagActief: [{ datum: plusDagen(vandaag, -3), punten: 245 }] });
  assert.deepStrictEqual(weekGrens(metActief), weekGrens(reeks), "een dag schilderen geeft geen ruimte voor meer training");
  console.log("  ok  je trainingsruimte blijft gelijk");

  const kopie = buildBackup();
  await api("/import", "POST", kopie);
  assert.deepStrictEqual(await nu(), d, "en het staat in de back-up");
  console.log("  ok  back-up en herstel");

  // Een wandeling van een uur waar geen hartslag bij zit.
  const wandel = (naam, begin, hr, rpe) => db.prepare(
    "INSERT INTO cardio_logs (id, date, type, duration_min, started_at, avg_hr, rpe) VALUES (?, ?, 'Wandelen', 60, ?, ?, ?)"
  ).run(naam, vandaag, begin, hr, rpe);
  const schatting = async (naam) => (await api("/cardio-logs")).find((c) => c.id === naam).hr_schatting;
  const berekend = async (naam) => (await api(`/sessions/${naam}`)).berekend;
  wandel("gedekt", om(13, 10), null, 6);
  wandel("ongedekt", om(20), null, 6);
  assert.deepStrictEqual(await schatting("gedekt"), { bpm: 104, bron: "dagmeting" });
  let b = await berekend("gedekt");
  assert.deepStrictEqual([b.tss, b.tssMethode], [alsUur, "hartslag (dagmeting)"]);
  assert.strictEqual(await schatting("ongedekt"), undefined, "geen dagmeting en te weinig eigen wandelingen");
  b = await berekend("ongedekt");
  assert.deepStrictEqual([b.tss, b.tssMethode], [60, "gevoel (RPE)"], "dan telt het gevoel, zoals het was");
  [90, 100, 110].forEach((hr, i) => wandel(`met-${i}`, om(6 + i), hr, null));
  assert.deepStrictEqual(await schatting("ongedekt"), { bpm: 100, bron: "eigen mediaan" });
  assert.strictEqual(await schatting("met-0"), undefined, "een gemeten hartslag gaat voor");
  assert.strictEqual(db.prepare("SELECT avg_hr FROM cardio_logs WHERE id = 'gedekt'").get().avg_hr, null, "de schatting wordt niet als meting bewaard");
  const opScherm = calc.computeSessionLoads({ cardioLogs: await api("/cardio-logs"), profiel: { maxHr: 185, restingHr: 50 } });
  const laatste = vormOp().reeks.at(-1);
  assert.strictEqual(opScherm.reduce((s, x) => s + x.punten, 0), laatste.tss - laatste.actief, "scherm en vorm rekenen met dezelfde punten");
  const voorCoach = require("./coach").buildCoachPayload().recenteCardio.find((c) => c.tssMethode === "hartslag (dagmeting)");
  assert.deepStrictEqual([voorCoach.tss, voorCoach.gem_hartslag], [alsUur, null], "de coach ziet dat het een schatting is");
  const zonderRust = calc.computeSessionTSS({ duration_min: 60, rpe: 3, hr_schatting: { bpm: 100, bron: "dagmeting" } }, null, calc.computeHrZones(185, null));
  assert.deepStrictEqual([zonderRust.tss, zonderRust.method], [30, "gevoel (RPE)"], "zonder rusthartslag telt het gevoel");
  console.log("  ok  een wandeling zonder hartslag telt op de dagmeting, of op je eigen mediaan");

  console.log("\nDagactiviteit: alles goed.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
