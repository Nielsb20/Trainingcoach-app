"use strict";

/**
 * coachControle.js — leest een krachtvoorstel na voordat de sporter het ziet.
 *
 * De coach stelde voor zaterdag en dinsdag vrijwel dezelfde training voor, en
 * squats op 0 kg waar het in dezelfde week 60 kg was. In de tekst stond dat de
 * twee verschilden; in de getallen niet. Zulke fouten zijn uit te rekenen, dus
 * dat hoeft de sporter niet te doen.
 */
const calc = require("./calculations");

const sleutel = (s) => String(s || "").trim().toLowerCase();
const dagenTussen = (a, b) => Math.abs(new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000;

// Vanaf dit deel gelijke oefeningen is het dezelfde training met een detail anders.
const DEEL_GELIJK = 0.7;
// Een week later dezelfde training is een schema; binnen een week is het dubbelop.
const BINNEN_DAGEN = 7;

function vrijwelGelijk(a, b) {
  const doelen = new Map((b || []).map((o) => [sleutel(o.naam), o]));
  const samen = (a || []).filter((o) => doelen.has(sleutel(o.naam)));
  if (samen.length < 2) return false;
  const gelijk = samen.filter((o) => {
    const p = doelen.get(sleutel(o.naam));
    return ["sets", "herhalingen", "gewichtKg"].every((k) => (o[k] ?? null) === (p[k] ?? null));
  });
  return gelijk.length / Math.max(a.length, b.length) >= DEEL_GELIJK;
}

/** Doet de sporter deze oefening doorgaans met gewicht? Kijkt naar de laatste vijf keer. */
function gebruiktGewicht(naam, workoutLogs) {
  const zwaarste = workoutLogs
    .flatMap((l) => l.exercises.filter((e) => sleutel(e.name) === sleutel(naam) && e.sets.length))
    .slice(0, 5)
    .map((e) => Math.max(...e.sets.map((s) => Number(s.weight) || 0)));
  return zwaarste.filter((w) => w > 0).length > zwaarste.length / 2;
}

/**
 * @param {Array} voorstellen  krachtVoorstel uit het antwoord
 * @param {object} context
 * @param {Array} context.workoutLogs  nieuwste eerst
 * @param {Array} context.planning     wat er al gepland staat
 * @param {function} context.datumVan  van "zaterdag 2026-12-26" naar een datum
 * @returns {Array<{soort, melding, opdracht}>}  melding is voor de sporter, opdracht voor de coach
 */
function controleerKracht(voorstellen, { workoutLogs = [], planning = [], datumVan }) {
  const punten = [];
  const nieuw = (voorstellen || []).map((v) => ({ datum: datumVan(v.dag), naam: v.schemaDag, oefeningen: v.oefeningen || [] }));
  // Staat er op die datum al kracht, dan vervangt het voorstel die training.
  const blijft = planning
    .filter((p) => p.discipline === "kracht" && !nieuw.some((n) => n.datum === p.date))
    .map((p) => ({ datum: p.date, naam: p.type, oefeningen: p.krachtDoelen || [] }));

  nieuw.forEach((a, i) => {
    [...nieuw.slice(i + 1), ...blijft].forEach((b) => {
      if (!a.datum || !b.datum || a.datum === b.datum || dagenTussen(a.datum, b.datum) >= BINNEN_DAGEN) return;
      if (!vrijwelGelijk(a.oefeningen, b.oefeningen)) return;
      const [eerst, dan] = [a.datum, b.datum].sort();
      punten.push({
        soort: "dubbel",
        melding: `De krachttrainingen van ${calc.formatDateNL(eerst)} en ${calc.formatDateNL(dan)} zijn vrijwel gelijk.`,
        opdracht:
          `De krachttrainingen op ${eerst} en ${dan} hebben vrijwel dezelfde sets, herhalingen en gewichten. ` +
          "Maak ze echt verschillend in de getallen bij oefeningen (andere schemaDag, minder oefeningen of sets, of ander gewicht) " +
          "en geef elk een eigen doel, of laat er een vervallen.",
      });
    });
    a.oefeningen
      .filter((o) => o.gewichtKg === 0 && gebruiktGewicht(o.naam, workoutLogs))
      .forEach((o) => punten.push({
        soort: "nul",
        oefening: o.naam,
        melding: `Bij ${o.naam} noemde de coach geen gewicht.`,
        opdracht: `${o.naam} op ${a.datum || "deze dag"} staat op 0 kg, terwijl de cliënt die oefening met gewicht doet. Geef het werkgewicht, of null als je het niet weet.`,
      }));
  });
  return punten;
}

/** Haalt een onterechte 0 weg: leeg laat het loggen terugvallen op de vorige keer. */
function zonderOnterechteNul(voorstellen, punten) {
  const nullen = new Set(punten.filter((p) => p.soort === "nul").map((p) => sleutel(p.oefening)));
  if (!nullen.size) return voorstellen;
  return voorstellen.map((v) => ({
    ...v,
    oefeningen: (v.oefeningen || []).map((o) => (o.gewichtKg === 0 && nullen.has(sleutel(o.naam)) ? { ...o, gewichtKg: null } : o)),
  }));
}

module.exports = { controleerKracht, zonderOnterechteNul };
