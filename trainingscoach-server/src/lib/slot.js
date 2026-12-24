"use strict";

/**
 * slot.js — een wachtwoord op de app.
 *
 * Eén gebruiker, dus geen accounts: één wachtwoord, dat je in de app instelt.
 * Zolang je dat niet doet verandert er niets. Een apparaat dat je één keer hebt
 * ontgrendeld blijft een jaar open, want een app die je in de sportschool om
 * een wachtwoord vraagt zet je dezelfde week weer uit.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { db } = require("../db/db");

const COOKIE = "tc_slot";
const JAAR_IN_SECONDEN = 365 * 24 * 60 * 60;
const MIN_LENGTE = 8;

// Tien pogingen per vijf minuten: ruim voor wie zich vergist, te weinig om te raden.
const MAX_POGINGEN = 10;
const VENSTER_MS = 5 * 60 * 1000;
let mislukt = [];

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "..", "data");
const SLEUTELBESTAND = path.join(DATA_DIR, "app-sleutel");

const sha256 = (tekst) => crypto.createHash("sha256").update(tekst).digest("hex");
const hashVan = (wachtwoord, zout) => crypto.scryptSync(String(wachtwoord), zout, 64);

const slotRij = () => db.prepare("SELECT * FROM app_slot WHERE id = 1").get();
const isIngesteld = () => !!slotRij();

function fout(status, tekst) {
  return Object.assign(new Error(tekst), { status });
}

/** Gooit 401 bij een verkeerd wachtwoord en 429 na te veel pogingen. */
function controleer(wachtwoord, nu = Date.now()) {
  mislukt = mislukt.filter((t) => nu - t < VENSTER_MS);
  if (mislukt.length >= MAX_POGINGEN) throw fout(429, "Te veel pogingen. Probeer het over vijf minuten opnieuw.");
  const rij = slotRij();
  if (rij && crypto.timingSafeEqual(hashVan(wachtwoord ?? "", rij.zout), Buffer.from(rij.hash, "hex"))) {
    mislukt = [];
    return;
  }
  mislukt.push(nu);
  throw fout(401, "Dat wachtwoord klopt niet.");
}

/** Stelt een wachtwoord in of vervangt het. Elk ander apparaat moet daarna opnieuw ontgrendelen. */
function stelIn(nieuw, huidig) {
  if (isIngesteld()) controleer(huidig);
  if (typeof nieuw !== "string" || nieuw.length < MIN_LENGTE) {
    throw fout(400, `Kies een wachtwoord van minstens ${MIN_LENGTE} tekens.`);
  }
  const zout = crypto.randomBytes(16).toString("hex");
  db.transaction(() => {
    db.prepare("INSERT OR REPLACE INTO app_slot (id, zout, hash) VALUES (1, ?, ?)").run(zout, hashVan(nieuw, zout).toString("hex"));
    db.prepare("DELETE FROM app_sessies").run();
  })();
}

function haalWeg() {
  db.exec("DELETE FROM app_slot; DELETE FROM app_sessies;");
}

/** Een nieuwe sleutel voor dit apparaat. Alleen de hash blijft hier. */
function nieuweSessie() {
  const sleutel = crypto.randomBytes(32).toString("hex");
  db.prepare("DELETE FROM app_sessies WHERE aangemaakt < datetime('now', '-1 year')").run();
  db.prepare("INSERT INTO app_sessies (sleutel_hash) VALUES (?)").run(sha256(sleutel));
  return sleutel;
}

function sleutelUit(req) {
  const deel = String(req.headers.cookie || "").split(";").map((d) => d.trim()).find((d) => d.startsWith(`${COOKIE}=`));
  return deel ? deel.slice(COOKIE.length + 1) : null;
}

function sluitSessie(req) {
  const sleutel = sleutelUit(req);
  if (sleutel) db.prepare("DELETE FROM app_sessies WHERE sleutel_hash = ?").run(sha256(sleutel));
}

/**
 * De sleutel voor scripts op dezelfde machine, zoals het ophalen van Garmin.
 * Hij staat in de datamap, naast de database: wie daar bij kan, kan toch al
 * overal bij. Zo hoeft er geen wachtwoord in een cron-taak.
 */
function scriptSleutel() {
  try {
    const bestaand = fs.readFileSync(SLEUTELBESTAND, "utf8").trim();
    if (bestaand) return bestaand;
  } catch { /* nog niet gemaakt */ }
  const sleutel = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(SLEUTELBESTAND, `${sleutel}\n`);
  return sleutel;
}

function isOpen(req) {
  if (!isIngesteld()) return true;
  const sleutel = sleutelUit(req);
  if (sleutel && db.prepare("SELECT 1 FROM app_sessies WHERE sleutel_hash = ? AND aangemaakt >= datetime('now', '-1 year')").get(sha256(sleutel))) {
    return true;
  }
  const script = req.headers["x-app-sleutel"];
  return !!script && crypto.timingSafeEqual(Buffer.from(sha256(String(script))), Buffer.from(sha256(scriptSleutel())));
}

/**
 * Houdt elk API-verzoek tegen zolang het apparaat niet is ontgrendeld.
 *
 * Open blijven alleen het slot zelf, de statuscontrole en de webhook: die roept
 * Strava aan, en die kan geen wachtwoord meesturen.
 */
const ZONDER_SLOT = new Set(["/health", "/strava/webhook"]);
function bewaker(req, res, next) {
  const pad = req.path.replace(/\/+$/, "").toLowerCase();
  if (ZONDER_SLOT.has(pad) || pad === "/slot" || pad === "/slot/open" || isOpen(req)) return next();
  res.status(401).json({ error: "De app zit op slot. Vul je wachtwoord in.", slot: true });
}

module.exports = {
  COOKIE, JAAR_IN_SECONDEN, SLEUTELBESTAND, bewaker, controleer, haalWeg, isIngesteld, isOpen,
  nieuweSessie, scriptSleutel, sluitSessie, stelIn,
};
