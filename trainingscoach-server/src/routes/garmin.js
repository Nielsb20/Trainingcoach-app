"use strict";

/** Garmin ophalen: de knop en status bij Loggen > Cardio, en de vragen van het script. */
const express = require("express");
const garmin = require("../lib/garminOphalen");

const router = express.Router();

// GET /api/garmin
router.get("/", (req, res) => res.json(garmin.status()));

// POST /api/garmin/ophalen, de knop. Met { nacht: true } vraagt de app het zelf, omdat vannacht ontbreekt.
router.post("/ophalen", (req, res) => {
  if (req.body?.nacht) garmin.vraagNacht();
  else garmin.vraag();
  res.status(202).json(garmin.status());
});

// POST /api/garmin/opdracht, van het script: moet ik iets doen?
router.post("/opdracht", (req, res) => res.json({ ophalen: garmin.opdracht() }));

// POST /api/garmin/resultaat  { gelukt, melding }, van het script
router.post("/resultaat", (req, res) => {
  garmin.resultaat(req.body || {});
  res.json({ ok: true });
});

module.exports = router;
