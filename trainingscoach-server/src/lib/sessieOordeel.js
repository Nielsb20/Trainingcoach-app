"use strict";

/**
 * sessieOordeel.js — de coach één training laten beoordelen.
 *
 * Voor fietsen en kracht hetzelfde: een opdracht en cijfers erin, een analyse en
 * tips eruit. Het antwoord wordt bewaard, want de training verandert niet en
 * elke vraag kost geld.
 */
const { db } = require("../db/db");

/** Het bewaarde oordeel over een sessie (cardio of kracht), of null. */
function bewaardOordeel(id) {
  const rij = db.prepare("SELECT * FROM session_feedback WHERE cardio_log_id = ?").get(id);
  return rij
    ? {
        analyse: rij.analyse,
        tips: rij.tips_json ? JSON.parse(rij.tips_json) : [],
        rawFeedback: rij.raw_feedback,
        date: rij.created_at,
      }
    : null;
}

async function vraagOordeel({ id, date, systemPrompt, payload }) {
  // Pas hier geladen, zodat een test hem kan vervangen.
  const { callCoachModel } = require("./llmProvider");
  const { rawText } = await callCoachModel({
    systemPrompt,
    userContent: JSON.stringify(payload),
    maxTokens: 800,
    // This call wants two fields, not a full consultation. Without its own
    // schema, Gemini was handed the coach contract and asked to fill in
    // cardio and strength proposals for a single ride it was only reviewing.
    responseSchema: {
      type: "OBJECT",
      properties: {
        analyse: { type: "STRING" },
        tips: { type: "ARRAY", items: { type: "STRING" } },
      },
      required: ["analyse", "tips"],
    },
  });

  let structured = null;
  try {
    structured = JSON.parse(rawText.replace(/^```json\s*/i, "").replace(/^```\s*/, "").replace(/```\s*$/, "").trim());
  } catch {
    structured = null;
  }

  const entry = {
    analyse: structured?.analyse || null,
    tips: Array.isArray(structured?.tips) ? structured.tips : [],
    rawFeedback: structured ? null : rawText,
  };
  db.prepare(
    `INSERT INTO session_feedback (cardio_log_id, date, analyse, tips_json, raw_feedback)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(cardio_log_id) DO UPDATE SET
       analyse = excluded.analyse, tips_json = excluded.tips_json,
       raw_feedback = excluded.raw_feedback, created_at = datetime('now')`
  ).run(id, date, entry.analyse, JSON.stringify(entry.tips), entry.rawFeedback);
  return { ...entry, date: new Date().toISOString(), uitCache: false };
}

module.exports = { bewaardOordeel, vraagOordeel };
