"use strict";
/**
 * Het voorstel van 24 december: zaterdag en dinsdag vrijwel dezelfde training,
 * en squats op 0 kg waar het 60 kg hoorde te zijn.
 */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/coachcontrole-selftest";
process.env.GEMINI_API_KEY = "test";
process.env.LLM_PROVIDER = "gemini";
require("node:fs").rmSync("/tmp/coachcontrole-selftest", { recursive: true, force: true });

const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const budget = require("../lib/coachBudget");
const { runCoachConsultation } = require("./coach");
const { replaceSchema } = require("./schema");

const dag = (n) => {
  const d = new Date(calc.todayStr() + "T00:00:00");
  d.setDate(d.getDate() + n);
  return calc.toDateStr(d);
};
const oef = (naam, sets, herhalingen, gewichtKg) => ({ naam, sets, herhalingen, gewichtKg });
const licht = [oef("Bulgarian Split Squat", 3, 8, 0), oef("Pull up", 3, 6, 2.5), oef("Dumbell press", 3, 8, 18),
  oef("Incline benchpress", 3, 8, 25), oef("Squat", 3, 8, 0), oef("Pavel row", 3, 8, 35), oef("Side raise", 3, 10, 2.25),
  oef("Face pull", 3, 10, 6.75), oef("Plank", 3, 3, null)];
const zwaar = licht.map((o) => (o.naam === "Squat" ? { ...o, gewichtKg: 60 } : o.naam === "Pull up" ? { ...o, herhalingen: 8 } : o));
const anders = licht.slice(0, 5).map((o) => ({ ...o, sets: 2, gewichtKg: o.naam === "Squat" ? 50 : o.gewichtKg }));
const sessie = (n, oefeningen) => ({ dag: dag(n), schemaDag: "Dinsdag", opVerzoek: n === 2, invulling: "x", oefeningen });
const antwoord = (...krachtVoorstel) => ({ analyse: "a", tips: [], waarschuwing: null, cardioVoorstel: [], krachtVoorstel });

let verzonden = [];
let antwoorden = [];
global.fetch = async (_url, opties) => {
  verzonden.push(JSON.parse(JSON.parse(opties.body).contents[0].parts[0].text));
  const a = antwoorden.shift();
  if (a instanceof Error) throw a;
  return { ok: true, json: async () => ({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(a) }] } }] }) };
};
async function vraag(...reeks) {
  budget.reset();
  verzonden = [];
  antwoorden = reeks;
  return runCoachConsultation({ question: "Kan ik zaterdag een krachtblokje doen?" });
}
const squat = (v) => v.oefeningen.find((o) => o.naam === "Squat").gewichtKg;

(async () => {
  replaceSchema({ days: [{ id: "d", name: "Dinsdag", exercises: licht.map((o, i) => ({ id: "e" + i, name: o.naam })) }] });
  const log = db.prepare("INSERT INTO workout_logs (id, date, day_name) VALUES (?, ?, 'Dinsdag')");
  const ex = db.prepare("INSERT INTO workout_log_exercises (id, workout_log_id, name, sort_order) VALUES (?, ?, ?, 0)");
  const set = db.prepare("INSERT INTO workout_log_sets (exercise_id, weight, reps, sort_order) VALUES (?, ?, 8, 0)");
  [["w1", 13, 57.5], ["w2", 16, 57.5]].forEach(([id, geleden, kg]) => {
    log.run(id, dag(-geleden));
    ex.run(id + "s", id, "Squat"); set.run(id + "s", kg);
    ex.run(id + "b", id, "Bulgarian Split Squat"); set.run(id + "b", 0);
  });

  let r = await vraag(antwoord(sessie(2, licht), sessie(5, zwaar)), antwoord(sessie(2, anders), sessie(5, zwaar)));
  assert.strictEqual(verzonden.length, 2, "de coach krijgt één kans om het te verbeteren");
  assert.strictEqual(verzonden[1].verbeterEerst.length, 2, "dubbele training en squat op 0 kg");
  assert.ok(verzonden[1].verbeterEerst.some((t) => t.startsWith("Squat")));
  assert.ok(!verzonden[1].verbeterEerst.some((t) => t.startsWith("Bulgarian")), "die doet hij altijd zonder gewicht");
  assert.strictEqual(squat(r.krachtVoorstel[0]), 50);
  assert.strictEqual(r.waarschuwing, null);
  console.log("  ok  het voorstel gaat terug naar de coach en komt verbeterd aan");

  r = await vraag(antwoord(sessie(2, licht), sessie(5, zwaar)), antwoord(sessie(2, licht), sessie(5, zwaar)));
  assert.strictEqual(verzonden.length, 2, "en niet vaker dan één keer");
  assert.match(r.waarschuwing, /vrijwel gelijk/);
  assert.strictEqual(squat(r.krachtVoorstel[0]), null, "een onterechte 0 komt nooit in je planning");
  assert.strictEqual(r.krachtVoorstel[0].oefeningen[0].gewichtKg, 0, "eigen gewicht blijft eigen gewicht");
  console.log("  ok  verbetert de coach het niet, dan staat er een waarschuwing bij");

  r = await vraag(antwoord(sessie(2, licht), sessie(5, zwaar)), new Error("geen verbinding"));
  assert.strictEqual(r.krachtVoorstel.length, 2);
  assert.match(r.waarschuwing, /vrijwel gelijk/);
  console.log("  ok  mislukt de tweede ronde, dan heb je het eerste antwoord nog");

  await vraag(antwoord(sessie(2, anders), sessie(5, zwaar)));
  assert.strictEqual(verzonden.length, 1);
  await vraag(antwoord(sessie(5, zwaar), sessie(12, zwaar)));
  assert.strictEqual(verzonden.length, 1, "een week later dezelfde training is gewoon een schema");
  console.log("  ok  een goed voorstel kost geen extra aanroep");

  db.prepare("INSERT INTO planned_sessions (id, date, type, description, discipline, strength_targets_json) VALUES ('p', ?, 'Dinsdag', 'x', 'kracht', ?)")
    .run(dag(5), JSON.stringify(zwaar));
  const metGewicht = licht.map((o) => (o.naam === "Squat" ? { ...o, gewichtKg: 55 } : o));
  await vraag(antwoord(sessie(2, metGewicht)), antwoord(sessie(2, anders)));
  assert.strictEqual(verzonden.length, 2);
  console.log("  ok  ook een training die al in je planning staat telt mee");

  console.log("\nAlle tests voor het nakijken van de coach geslaagd.");
})().catch((err) => { console.error(err); process.exit(1); });
