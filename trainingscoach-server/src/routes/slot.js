"use strict";

const express = require("express");
const slot = require("../lib/slot");

const router = express.Router();

// Geen `secure`: de app draait thuis op gewoon http, en dan zou de browser de
// cookie weggooien. Lax houdt verzoeken vanaf andere websites tegen en laat de
// terugkeer vanaf Strava door.
const cookieOpties = { httpOnly: true, sameSite: "lax", path: "/" };
const ontgrendel = (res) =>
  res.cookie(slot.COOKIE, slot.nieuweSessie(), { ...cookieOpties, maxAge: slot.JAAR_IN_SECONDEN * 1000 });

const probeer = (doe) => (req, res) => {
  try {
    doe(req, res);
    res.json({ ingesteld: slot.isIngesteld(), open: true });
  } catch (err) {
    if (!err.status) throw err;
    // Bewust geen 401: die betekent "dit apparaat zit op slot", en dan zou een
    // tikfout bij het wijzigen je hele scherm afsluiten.
    res.status(err.status === 401 ? 403 : err.status).json({ error: err.message });
  }
};

// GET /api/slot - is er een wachtwoord, en is dit apparaat al ontgrendeld?
router.get("/", (req, res) => res.json({ ingesteld: slot.isIngesteld(), open: slot.isOpen(req) }));

// POST /api/slot/open  { wachtwoord }
router.post("/open", probeer((req, res) => {
  if (!slot.isIngesteld()) return;
  slot.controleer(req.body?.wachtwoord);
  ontgrendel(res);
}));

// PUT /api/slot/wachtwoord  { nieuw, huidig? }
router.put("/wachtwoord", probeer((req, res) => {
  slot.stelIn(req.body?.nieuw, req.body?.huidig);
  slot.scriptSleutel(); // klaarzetten voor het Garmin-script
  ontgrendel(res);
}));

// POST /api/slot/weghalen  { huidig }
router.post("/weghalen", probeer((req, res) => {
  if (slot.isIngesteld()) slot.controleer(req.body?.huidig);
  slot.haalWeg();
  res.clearCookie(slot.COOKIE, cookieOpties);
}));

// POST /api/slot/dicht - dit apparaat weer op slot
router.post("/dicht", (req, res) => {
  slot.sluitSessie(req);
  res.clearCookie(slot.COOKIE, cookieOpties);
  res.status(204).end();
});

module.exports = router;
