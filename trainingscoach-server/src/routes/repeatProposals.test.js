"use strict";
/** Voorstellen verdwijnen alleen als er nieuwe voor in de plaats komen. */
const assert = require("node:assert");
const fs = require("node:fs");
fs.rmSync("/tmp/repeat-selftest", { recursive: true, force: true });
process.env.DATA_DIR = "/tmp/repeat-selftest";

const { db, initSchema } = require("../db/db");
initSchema();
const { createProposalsFromCoachEntry } = require("./planned");

const antwoord = (id, voorstel) =>
  db.prepare("INSERT INTO coach_history (id, date, cardio_voorstel_json) VALUES (?, ?, ?)")
    .run(id, new Date().toISOString(), JSON.stringify(voorstel));
const statussen = () => db.prepare("SELECT status FROM planned_sessions ORDER BY id").all().map((r) => r.status);

antwoord("a", [{ dag: "zaterdag", type: "Fietsen", invulling: "x" }, { dag: "zondag", type: "Fietsen", invulling: "y" }]);
antwoord("b", []);

createProposalsFromCoachEntry("a");
createProposalsFromCoachEntry("b");
assert.deepStrictEqual(statussen(), ["voorgesteld", "voorgesteld"]);
console.log("  ok  een antwoord zonder voorstellen laat de vorige staan");

db.prepare("UPDATE planned_sessions SET status = 'gepland' WHERE id = 'plan-a-0'").run();
const weer = createProposalsFromCoachEntry("a");
assert.deepStrictEqual(statussen(), ["gepland", "voorgesteld"]);
assert.deepStrictEqual([weer.created.length, weer.skipped.length], [1, 1]);
console.log("  ok  hetzelfde antwoord nog eens: wat je aannam blijft, de rest komt terug");
