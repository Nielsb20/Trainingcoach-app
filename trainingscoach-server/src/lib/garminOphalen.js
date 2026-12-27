"use strict";

/**
 * garminOphalen.js — wanneer het Garmin-script moet draaien.
 *
 * Het script staat buiten de container, want daar staan de Garmin-sessie en
 * Python. De app kan het dus niet zelf starten. Daarom komt het script elke
 * minuut vragen of er iets te doen is (--op-verzoek), en staat hier het antwoord.
 */
const { db } = require("../db/db");
const { hartslagPerTraining } = require("./krachtHartslag");
const calc = require("./calculations");

const MINUUT = 60000;
// De band heeft na een training even nodig om te synchroniseren. Lukte dat niet
// op tijd, dan volgt nog één poging. Meer niet: te vaak vragen en Garmin
// blokkeert het adres.
const NA_TRAINING = [15 * MINUUT, 45 * MINUUT];
const MINIMAAL_ERTUSSEN = 3 * MINUUT;
// Hoe lang na de vorige keer de app vanzelf weer om de nacht mag vragen.
const NACHT_OPNIEUW = 20 * MINUUT;
const TE_LANG_BEZIG = 10 * MINUUT;
const TE_LAAT = 6 * 60 * MINUUT;

const lees = () => db.prepare("SELECT * FROM garmin_ophalen WHERE id = 1").get();
const isBezig = (r, nu) => !!r.gestart_at && r.gestart_at > (r.klaar_at || 0) && nu - r.gestart_at < TE_LANG_BEZIG;

/** Het eerstvolgende tijdstip waarop er na een krachttraining opgehaald moet worden, of null. */
function naTraining(nu, gestart) {
  // created_at is het moment van opslaan. Een training die je dagen later nog
  // invult staat al lang bij Garmin en komt met de ochtendronde mee.
  const vanaf = calc.toDateStr(new Date(nu - TE_LAAT));
  const logs = db.prepare(
    "SELECT id, duration_min, CAST(strftime('%s', created_at) AS INTEGER) * 1000 AS op FROM workout_logs WHERE date >= ?"
  ).all(vanaf);
  if (!logs.length) return null;

  const hartslag = hartslagPerTraining();
  const compleet = (l) => hartslag.has(l.id) && hartslag.get(l.id).duurMin >= (l.duration_min || 0) * 0.8;
  const momenten = logs
    .flatMap((l) => [l.op + NA_TRAINING[0], ...(compleet(l) ? [] : [l.op + NA_TRAINING[1]])])
    .filter((m) => m > (gestart || 0) && m > nu - TE_LAAT);
  return momenten.length ? Math.min(...momenten) : null;
}

function vraag(nu = Date.now()) {
  db.prepare("UPDATE garmin_ophalen SET gevraagd_at = ? WHERE id = 1").run(nu);
}

/**
 * Vandaag is geopend en de nacht staat er nog niet. Zonder die nacht rekent de
 * vorm met het herstel van gisteren. Gebeurt vanzelf, dus veel terughoudender
 * dan de knop: niet als hij er al is en niet vlak na de vorige poging.
 */
function vraagNacht(nu = Date.now()) {
  const r = lees();
  const binnen = db.prepare("SELECT 1 FROM wellness_logs WHERE date = ? AND sleep_minutes IS NOT NULL").get(calc.toDateStr(new Date(nu)));
  if (binnen || isBezig(r, nu) || nu - Math.max(r.gestart_at || 0, r.gevraagd_at || 0) < NACHT_OPNIEUW) return;
  vraag(nu);
}

/** Het script vraagt of het moet ophalen. Bij ja geldt het meteen als gestart. */
function opdracht(nu = Date.now()) {
  db.prepare("UPDATE garmin_ophalen SET gezien_at = ? WHERE id = 1").run(nu);
  const r = lees();
  if (isBezig(r, nu) || nu - (r.gestart_at || 0) < MINIMAAL_ERTUSSEN) return false;
  const moment = naTraining(nu, r.gestart_at);
  const nodig = (r.gevraagd_at || 0) > (r.gestart_at || 0) || (moment !== null && moment <= nu);
  if (nodig) db.prepare("UPDATE garmin_ophalen SET gestart_at = ? WHERE id = 1").run(nu);
  return nodig;
}

function resultaat({ gelukt, melding }, nu = Date.now()) {
  db.prepare("UPDATE garmin_ophalen SET klaar_at = ?, gelukt = ?, melding = ? WHERE id = 1")
    .run(nu, gelukt ? 1 : 0, String(melding || "").slice(0, 500));
}

function status(nu = Date.now()) {
  const r = lees();
  return {
    // Komt het script niet langs, dan gebeurt er na een klik niets.
    actief: !!r.gezien_at && nu - r.gezien_at < 5 * MINUUT,
    bezig: isBezig(r, nu),
    wacht: (r.gevraagd_at || 0) > (r.gestart_at || 0),
    klaarAt: r.klaar_at,
    gelukt: r.klaar_at ? !!r.gelukt : null,
    melding: r.melding || "",
    volgendeAt: naTraining(nu, r.gestart_at),
  };
}

module.exports = { opdracht, resultaat, status, vraag, vraagNacht };
