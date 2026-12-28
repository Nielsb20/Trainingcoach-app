"use strict";

const express = require("express");
const calc = require("../lib/calculations");
const { DEEL, dagactiviteit, kiesActief, maakWandeling } = require("../lib/dagactiviteit");
const { plusDagen } = require("../lib/vormVooruit");

const router = express.Router();

// GET /api/dagactiviteit?dagen=91
router.get("/", (req, res) => {
  const dagen = Math.min(Math.max(Math.round(Number(req.query.dagen)) || 91, 1), 730);
  const vandaag = calc.todayStr();
  res.json(dagactiviteit(plusDagen(vandaag, 1 - dagen), vandaag));
});

const isDatum = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");

// PUT /api/dagactiviteit/:datum {keuze: "niet"|"licht"|"gewoon"|"zwaar"|null}
router.put("/:datum", (req, res) => {
  const keuze = req.body?.keuze ?? null;
  if (!isDatum(req.params.datum) || (keuze !== null && !Object.hasOwn(DEEL, keuze))) {
    return res.status(400).json({ error: "Kies niet, licht, gewoon of zwaar." });
  }
  kiesActief(req.params.datum, keuze);
  res.json(dagactiviteit(req.params.datum, req.params.datum).dagen[0] ?? null);
});

// POST /api/dagactiviteit/:datum/wandeling {begin, eind} in ms
router.post("/:datum/wandeling", (req, res) => {
  const { begin, eind } = req.body || {};
  if (!isDatum(req.params.datum) || !Number.isFinite(begin) || !Number.isFinite(eind)) {
    return res.status(400).json({ error: "Geef een datum, begin en eind." });
  }
  const id = maakWandeling(req.params.datum, begin, eind);
  if (!id) return res.status(404).json({ error: "In die tijd staat geen activiteit (meer)." });
  res.status(201).json({ id });
});

module.exports = router;
