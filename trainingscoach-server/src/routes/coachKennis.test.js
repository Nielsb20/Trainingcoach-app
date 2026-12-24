"use strict";
/** Wat de coach weet (doelen, gepland naast gedaan), welk model antwoordt, en de extra controles. */
const assert = require("node:assert");
process.env.DATA_DIR = "/tmp/coachkennis-selftest";
process.env.GEMINI_API_KEY = "g";
process.env.ANTHROPIC_API_KEY = "a";
["LLM_PROVIDER", "GEMINI_MODEL", "ANTHROPIC_MODEL", "COACH_MAX_OUTPUT_TOKENS"].forEach((k) => delete process.env[k]);
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });

const express = require("express");
const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const budget = require("../lib/coachBudget");
const { controleerVoorstel } = require("../lib/coachControle");
const { callCoachModel, describeProvider } = require("../lib/llmProvider");
const coach = require("./coach");

const dag = (n) => {
  const d = new Date(calc.todayStr() + "T00:00:00");
  d.setDate(d.getDate() + n);
  return calc.toDateStr(d);
};
const echteFetch = global.fetch;
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

(async () => {
  /* ------------------------------- doelen ------------------------------- */
  assert.strictEqual(coach.buildCoachPayload().doelen, null, "niets ingevuld is null, geen lijst lege velden");
  db.prepare("UPDATE training_goals SET goal = 'Alpe d''Huez', limitations = 'linkerknie', available_weekdays = 'Dinsdag' WHERE id = 1").run();
  assert.deepStrictEqual(coach.buildCoachPayload().doelen, {
    doel: "Alpe d'Huez", blessuresEnBeperkingen: "linkerknie", beschikbareWeekdagen: ["Dinsdag"], bijgewerktOp: null,
  });
  console.log("  ok  doelen en blessures gaan bij elke vraag mee");

  /* ------------------------- gepland naast gedaan ------------------------ */
  assert.strictEqual(coach.buildCoachPayload().planVersusGedaan, null);
  db.prepare("INSERT INTO workout_logs (id, date, day_name, rpe, duration_min) VALUES ('w', ?, 'Dinsdag', 9, 50)").run(dag(-4));
  db.prepare("INSERT INTO workout_log_exercises (id, workout_log_id, name, sort_order) VALUES ('e', 'w', 'Squat', 0)").run();
  db.prepare("INSERT INTO workout_log_sets (exercise_id, weight, reps, sort_order) VALUES ('e', 60, 8, 0)").run();
  const plan = db.prepare("INSERT INTO planned_sessions (id, date, type, description, discipline, status, strength_targets_json) VALUES (?, ?, ?, 'x', ?, ?, ?)");
  plan.run("p1", dag(-4), "Dinsdag", "kracht", "gepland", JSON.stringify([{ naam: "Squat", sets: 3, herhalingen: 8, gewichtKg: 60 }]));
  plan.run("p2", dag(-3), "Fietsen", "cardio", "gepland", null);
  plan.run("p3", dag(-2), "Fietsen", "cardio", "overgeslagen", null);
  plan.run("p4", dag(-40), "Fietsen", "cardio", "overgeslagen", null);
  plan.run("p5", dag(-1), "Fietsen", "cardio", "voorgesteld", null);
  const pvg = coach.buildCoachPayload().planVersusGedaan;
  assert.deepStrictEqual([pvg.gedaan, pvg.overgeslagen, pvg.sessies.length], [1, 2, 3]);
  assert.strictEqual(pvg.sessies[0].gedaan.rpe, 9);
  assert.deepStrictEqual(pvg.sessies[0].gedaan.oefeningen, [{ naam: "Squat", sets: ["60kg x 8"] }]);
  assert.strictEqual(pvg.sessies[0].gepland.oefeningen[0].gewichtKg, 60);
  assert.strictEqual(pvg.sessies[1].zelfOvergeslagen, false, "niets gelogd is geen keuze");
  assert.strictEqual(pvg.sessies[2].zelfOvergeslagen, true);
  assert.strictEqual(coach.buildCoachPayload().recenteKrachttrainingen[0].rpe, 9);
  console.log("  ok  de coach ziet wat er van het plan terechtkwam");

  /* ------------------------------ controles ------------------------------ */
  const logs = [{ date: dag(-4), exercises: [{ name: "Squat", sets: [{ weight: 60, reps: 8 }] }, { name: "Side raise", sets: [{ weight: 5, reps: 10 }] }] }];
  const kracht = (n, kg, reps = 8, naam = "Squat") => ({ dag: dag(n), schemaDag: "Dinsdag", oefeningen: [{ naam, sets: 3, herhalingen: reps, gewichtKg: kg }] });
  const rit = (n, invulling, blokken = null) => ({ dag: dag(n), type: "Fietsen", invulling, blokken });
  const soorten = (k, c = [], planning = []) =>
    controleerVoorstel(k, c, { workoutLogs: logs, planning, datumVan: (d) => d }).map((p) => p.soort);
  assert.deepStrictEqual(soorten([kracht(1, 62.5)]), []);
  assert.deepStrictEqual(soorten([kracht(1, 80)]), ["sprong"]);
  assert.deepStrictEqual(soorten([kracht(1, 67.5, 3)]), [], "zwaarder met minder herhalingen is geen sprong");
  assert.deepStrictEqual(soorten([kracht(1, 7.5, 10, "Side raise")]), [], "één dumbbell zwaarder kan niet kleiner");
  assert.deepStrictEqual(soorten([kracht(1, 100, 8, "Nieuw")]), [], "zonder historie valt er niets te vergelijken");

  const vo2 = [{ soort: "interval", aanPctFtp: 110 }];
  assert.deepStrictEqual(soorten([kracht(1, 60)], [rit(2, "5x4 min", vo2)]), ["benen"]);
  assert.deepStrictEqual(soorten([kracht(1, 60)], [rit(2, "4x4 VO2max")]), ["benen"]);
  assert.deepStrictEqual(soorten([kracht(1, 60)], [rit(2, "rustig, geen intervallen")]), []);
  assert.deepStrictEqual(soorten([kracht(1, 60)], [rit(2, "intervallen", [{ soort: "duur", pctFtp: 65 }])]), [], "de blokken gaan voor");
  assert.deepStrictEqual(soorten([kracht(1, 40)], [rit(2, "x", vo2)]), [], "een lichte beensessie mag");
  assert.deepStrictEqual(soorten([kracht(1, 60)], [rit(3, "x", vo2)]), []);
  const gepland = [
    { discipline: "kracht", date: dag(1), type: "Dinsdag", krachtDoelen: kracht(1, 60).oefeningen },
    { discipline: "cardio", date: dag(2), type: "Fietsen", description: "x", structuur: vo2 },
  ];
  assert.deepStrictEqual(soorten([kracht(1, 60)], [], gepland), ["benen"]);
  assert.deepStrictEqual(soorten([], [rit(2, "x", vo2)], gepland), ["benen"]);
  assert.deepStrictEqual(soorten([], [], gepland), [], "wat er al stond is niet de fout van dit antwoord");
  console.log("  ok  sprongen in gewicht en zware benen voor intervallen vallen op");

  /* ------------------------------- modellen ------------------------------ */
  const app = express();
  app.use(express.json());
  app.use("/", coach);
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const basis = `http://127.0.0.1:${server.address().port}`;
  let verzonden = null;
  let antwoord = null;
  let anthropicLijst = json({ data: [{ id: "claude-sonnet-5-6", display_name: "Claude Sonnet 5.6" }] });
  global.fetch = async (url, opties) => {
    if (String(url).startsWith(basis)) return echteFetch(url, opties);
    if (String(url).includes("anthropic.com/v1/models")) return anthropicLijst;
    if (String(url).includes("/models?")) {
      const m = (name, methode = "generateContent") => ({ name: `models/${name}`, displayName: name, supportedGenerationMethods: [methode] });
      return json({ models: [m("gemini-3.8-flash"), m("gemini-3-flash-image"), m("gemini-embedding-001", "embedContent"), m("gemma-3")] });
    }
    verzonden = { url: String(url), body: JSON.parse(opties.body) };
    return antwoord;
  };
  const haal = async () => (await fetch(`${basis}/modellen`)).json();
  const kies = (model) => fetch(`${basis}/model`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model }) });
  const vraag = () => {
    budget.reset();
    return callCoachModel({ systemPrompt: "s", userContent: "u" });
  };

  let m = await haal();
  assert.deepStrictEqual(m.modellen.map((x) => x.id), ["claude-sonnet-5-6", "gemini-3.8-flash"], "alleen tekstmodellen");
  assert.strictEqual(m.standaard, "gemini-3-flash-preview");
  assert.strictEqual(m.gekozen, null);
  assert.strictEqual((await kies("gemini-bestaat-niet")).status, 400);
  assert.strictEqual((await kies("claude-sonnet-5-6")).status, 200);
  assert.deepStrictEqual(describeProvider(), { configured: true, provider: "anthropic", model: "claude-sonnet-5-6" });
  console.log("  ok  je kiest uit wat je sleutels mogen gebruiken");

  antwoord = json({ stop_reason: "tool_use", content: [{ type: "thinking", thinking: "" }, { type: "tool_use", input: { analyse: "a" } }] });
  assert.strictEqual((await vraag()).rawText, '{"analyse":"a"}');
  assert.deepStrictEqual(verzonden.body.tool_choice, { type: "auto" }, "nieuwe modellen weigeren een vastgezette tool");
  assert.match(verzonden.body.system, /tool "antwoord"/);
  assert.strictEqual(verzonden.body.max_tokens, 16000, "nadenken gaat van hetzelfde budget af");
  antwoord = json({ stop_reason: "end_turn", content: [{ type: "text", text: '{"analyse":"b"}' }] });
  assert.strictEqual((await vraag()).rawText, '{"analyse":"b"}');
  antwoord = json({ stop_reason: "refusal", content: [] });
  await assert.rejects(vraag(), /wilde deze vraag niet/);
  antwoord = json({ error: { message: "not found" } }, 404);
  await assert.rejects(vraag(), /niet \(meer\) beschikbaar/);

  antwoord = json({ stop_reason: "tool_use", content: [{ type: "tool_use", input: { analyse: "a", tips: [] } }] });
  budget.reset();
  assert.strictEqual((await coach.runCoachConsultation({ question: "q" })).model, "claude-sonnet-5-6");
  assert.strictEqual((await (await fetch(`${basis}/history`)).json())[0].model, "claude-sonnet-5-6");
  console.log("  ok  het gekozen model antwoordt, en dat staat erbij");

  anthropicLijst = json({ error: { message: "stuk" } }, 500);
  m = await haal();
  assert.deepStrictEqual([m.modellen.length, m.fouten.length], [1, 1], "één kapotte lijst houdt de andere niet tegen");
  delete process.env.ANTHROPIC_API_KEY;
  assert.strictEqual(describeProvider().model, "gemini-3-flash-preview", "zonder sleutel telt de keuze niet");
  process.env.ANTHROPIC_API_KEY = "a";
  await kies(null);
  assert.strictEqual(describeProvider().provider, "gemini");
  process.env.LLM_PROVIDER = "anthropic";
  await vraag().catch(() => {});
  assert.strictEqual(verzonden.body.model, "claude-sonnet-4-6");
  assert.deepStrictEqual(verzonden.body.tool_choice, { type: "tool", name: "antwoord" });
  console.log("  ok  zonder keuze blijft alles zoals het in .env staat");

  server.close();
  console.log("\nAlle tests voor wat de coach weet geslaagd.");
})().catch((err) => { console.error(err); process.exit(1); });
