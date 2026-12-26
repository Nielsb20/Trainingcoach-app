"use strict";

/**
 * pauze.js — periodes waarin je bewust niet traint.
 *
 * Een pauze verandert de geplande trainingen zelf niet. Haal je hem weg, dan
 * is alles weer zoals het was. Hij bepaalt alleen hoe ernaar gekeken wordt:
 * wat in een pauze valt is niet overgeslagen, en de coach zet er niets neer.
 */
const { db } = require("../db/db");
const calc = require("./calculations");

const REDENEN = ["vakantie", "ziek", "blessure", "druk", "anders"];
const MAX_DAGEN = 366;

const dagen = (van, tot) => Math.round((new Date(tot + "T12:00:00") - new Date(van + "T12:00:00")) / 86400000);
const isDatum = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "") && !isNaN(new Date(d + "T12:00:00"));

function fout(tekst) {
  return Object.assign(new Error(tekst), { status: 400 });
}

const allePauzes = () => db.prepare("SELECT id, van, tot, reden FROM pauzes ORDER BY van").all();

function inPauze(datum) {
  return !!db.prepare("SELECT 1 FROM pauzes WHERE van <= ? AND tot >= ?").get(datum, datum);
}

/** Maakt een pauze, of werkt hem bij als het id al bestaat. */
function bewaarPauze({ id, van, tot, reden }) {
  if (!id || typeof id !== "string") throw fout("Er ontbreekt een id.");
  if (!isDatum(van) || !isDatum(tot)) throw fout("Vul een begin- en einddatum in.");
  if (tot < van) throw fout("De einddatum ligt voor de begindatum.");
  if (dagen(van, tot) > MAX_DAGEN) throw fout("Een pauze kan hooguit een jaar duren.");
  if (!REDENEN.includes(reden)) throw fout("Kies een reden.");
  db.prepare(
    `INSERT INTO pauzes (id, van, tot, reden) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET van = excluded.van, tot = excluded.tot, reden = excluded.reden`
  ).run(id, van, tot, reden);
  return db.prepare("SELECT id, van, tot, reden FROM pauzes WHERE id = ?").get(id);
}

/** Wat eraan komt, loopt, of de laatste acht weken voorbij is. */
function pauzesVoorCoach(vandaag = calc.todayStr()) {
  const rijen = allePauzes().filter((p) => dagen(p.tot, vandaag) <= 56);
  return rijen.length
    ? rijen.map((p) => ({
        van: p.van,
        totEnMet: p.tot,
        dagen: dagen(p.van, p.tot) + 1,
        reden: p.reden,
        stand: p.van > vandaag ? "komt nog" : p.tot >= vandaag ? "loopt nu" : `${dagen(p.tot, vandaag)} dagen geleden afgelopen`,
      }))
    : null;
}

module.exports = { REDENEN, allePauzes, inPauze, bewaarPauze, pauzesVoorCoach };
