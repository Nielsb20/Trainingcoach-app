"use strict";

/**
 * sessieOordeel.js — de coach één training laten beoordelen.
 *
 * Voor fietsen en kracht hetzelfde: een opdracht en cijfers erin, een analyse en
 * tips eruit. Het antwoord wordt bewaard, want de training verandert niet en
 * elke vraag kost geld.
 */
const { db } = require("../db/db");
const calc = require("./calculations");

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

/** Wat de coach de laatste vier weken over losse trainingen zei, oudste eerst. */
function recenteOordelen(limiet = 6) {
  const vanaf = new Date(calc.todayStr() + "T00:00:00");
  vanaf.setDate(vanaf.getDate() - 28);
  const kort = (t, n) => (t && t.length > n ? `${t.slice(0, n)}…` : t);
  return db
    .prepare("SELECT date, analyse, tips_json FROM session_feedback WHERE date >= ? AND analyse IS NOT NULL ORDER BY date DESC LIMIT ?")
    .all(calc.toDateStr(vanaf), limiet)
    .reverse()
    .map((r) => ({
      datum: r.date,
      oordeel: kort(r.analyse, 400),
      tips: (r.tips_json ? JSON.parse(r.tips_json) : []).slice(0, 3).map((t) => kort(t, 160)),
    }));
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

module.exports = { bewaardOordeel, recenteOordelen, vraagOordeel };
