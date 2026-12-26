"use strict";

/**
 * coachControle.js — leest een voorstel na voordat de sporter het ziet.
 *
 * De coach stelde voor zaterdag en dinsdag vrijwel dezelfde training voor, en
 * squats op 0 kg waar het in dezelfde week 60 kg was. In de tekst stond dat de
 * twee verschilden; in de getallen niet. Zulke fouten zijn uit te rekenen, dus
 * dat hoeft de sporter niet te doen.
 */
const calc = require("./calculations");
const { geplandePunten, weekGrens } = require("./planBelasting");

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

/* Benen waarop je de dag erna geen intervallen rijdt. */
const BEENOEFENING = /squat|dead\s?lift|lunge|leg\s?press|beenpers|hip\s?thrust|step[\s-]?up|uitval/i;
const INTERVAL = /interval|vo2|drempel|threshold|sprint/i;
// "Rustig, geen intervallen" is geen intervaltraining.
const GEEN_INTERVAL = /(geen|zonder)\s+(\S+\s+)?(interval|vo2|drempel|threshold|sprint)\S*/gi;
// Zoveel boven de beste recente prestatie is geen stap maar een sprong.
const MAX_STIJGING = 1.1;
const MIN_SPRONG_KG = 2.5;
const HISTORIE_DAGEN = 90;
// Vanaf dit deel van je beste prestatie zijn de benen de dag erna niet fris.
const DEEL_ZWAAR = 0.85;

const kracht1RM = calc.estimateOneRepMax;

function besteRecente(naam, workoutLogs) {
  const sets = workoutLogs
    .filter((l) => dagenTussen(l.date, calc.todayStr()) <= HISTORIE_DAGEN)
    .flatMap((l) => l.exercises.filter((e) => sleutel(e.name) === sleutel(naam)).flatMap((e) => e.sets))
    .filter((s) => Number(s.weight) > 0 && Number(s.reps) > 0);
  if (!sets.length) return null;
  return {
    kg: Math.max(...sets.map((s) => Number(s.weight))),
    max: Math.max(...sets.map((s) => kracht1RM(Number(s.weight), Number(s.reps)))),
  };
}

function gewichtssprongen(sessies, workoutLogs) {
  return sessies.flatMap((s) => s.oefeningen.flatMap((o) => {
    const beste = o.gewichtKg > 0 ? besteRecente(o.naam, workoutLogs) : null;
    if (!beste || o.gewichtKg - beste.kg <= MIN_SPRONG_KG) return [];
    if (kracht1RM(o.gewichtKg, o.herhalingen) <= beste.max * MAX_STIJGING) return [];
    const kg = (n) => String(n).replace(".", ",");
    return [{
      soort: "sprong",
      melding: `${o.naam} op ${kg(o.gewichtKg)} kg is een grote stap: de laatste maanden was ${kg(beste.kg)} kg je zwaarste.`,
      opdracht: `${o.naam} op ${s.datum || "deze dag"} staat op ${o.gewichtKg} kg, terwijl ${beste.kg} kg het zwaarste was van de afgelopen ${HISTORIE_DAGEN} dagen. Kies een kleinere stap die past bij wat er gelogd is.`,
    }];
  }));
}

function zwareBenen(oefeningen, workoutLogs) {
  return oefeningen.some((o) => {
    if (!BEENOEFENING.test(o.naam) || !(o.gewichtKg > 0) || (o.sets ?? 3) < 3) return false;
    const beste = besteRecente(o.naam, workoutLogs);
    return !!beste && kracht1RM(o.gewichtKg, o.herhalingen) >= beste.max * DEEL_ZWAAR;
  });
}

function isInterval(type, tekst, blokken) {
  // Zijn er blokken, dan zeggen die het precies; anders moet de tekst het doen.
  if (Array.isArray(blokken) && blokken.length) {
    return blokken.some((b) => (b.soort === "interval" ? b.aanPctFtp >= 91 : b.soort === "duur" && b.pctFtp >= 91));
  }
  return INTERVAL.test(`${type || ""} ${tekst || ""}`.replace(GEEN_INTERVAL, ""));
}

function benenVoorIntervallen(krachtNieuw, krachtBlijft, cardio, planning, { workoutLogs, datumVan }) {
  const nieuw = cardio
    .map((c) => ({ nieuw: true, datum: datumVan(c.dag), zwaar: isInterval(c.type, c.invulling, c.blokken) }));
  const blijft = planning
    .filter((p) => p.discipline === "cardio" && !nieuw.some((n) => n.datum === p.date))
    .map((p) => ({ datum: p.date, zwaar: isInterval(p.type, p.description, p.structuur) }));
  const intervallen = [...nieuw, ...blijft].filter((c) => c.zwaar && c.datum);
  const krachtdagen = [...krachtNieuw.map((k) => ({ ...k, nieuw: true })), ...krachtBlijft]
    .filter((k) => k.datum && zwareBenen(k.oefeningen, workoutLogs));

  return krachtdagen.flatMap((k) => intervallen
    // Wat al helemaal in de planning stond is niet iets wat dit antwoord fout doet.
    .filter((c) => c.datum > k.datum && dagenTussen(k.datum, c.datum) === 1 && (k.nieuw || c.nieuw))
    .map((c) => ({
      soort: "benen",
      melding: `Op ${calc.formatDateNL(k.datum)} staat een zware beentraining, met intervallen de dag erna.`,
      opdracht:
        `Op ${k.datum} staat een zware beentraining en op ${c.datum} een intervaltraining. Maak een van de twee lichter ` +
        "of zet de cardio op een andere dag. Laat vaste krachtdagen en vastgezette sessies staan, tenzij de cliënt er zelf om vroeg.",
    })));
}

/**
 * Zeven dagen achter elkaar met veel meer belasting dan de sporter gewend is.
 * Vooral na een rustige periode: de benen zijn fris, de belastbaarheid is weg.
 */
function teSnelOpbouwen(kracht, cardio, planning, { reeks, gebruikelijk, evenementen = [], datumVan }) {
  const grens = weekGrens(reeks);
  if (!grens) return [];
  const nieuw = [
    ...(kracht || []).map((k) => ({ discipline: "kracht", type: k.schemaDag, description: k.invulling, date: datumVan(k.dag) })),
    ...(cardio || []).map((c) => ({ discipline: "cardio", type: c.type, description: c.invulling, structuur: c.blokken, date: datumVan(c.dag) })),
  ].filter((s) => s.date).map((s) => ({ ...s, nieuw: true }));
  const blijft = planning.filter((p) => !nieuw.some((n) => n.date === p.date && n.discipline === p.discipline));
  const sessies = [...nieuw, ...blijft]
    // De dag van het evenement hoort zwaar te zijn.
    .filter((s) => !evenementen.includes(s.date))
    .map((s) => ({ ...s, punten: geplandePunten(s, gebruikelijk) }))
    .sort((a, b) => (a.date > b.date ? 1 : -1));

  let zwaarste = null;
  sessies.forEach((s) => {
    const week = sessies.filter((x) => x.date >= s.date && dagenTussen(s.date, x.date) < 7);
    const totaal = week.reduce((som, x) => som + x.punten, 0);
    if (week.some((x) => x.nieuw) && (!zwaarste || totaal > zwaarste.totaal)) zwaarste = { van: s.date, tot: week.at(-1).date, totaal };
  });
  if (!zwaarste || zwaarste.totaal <= grens.maximaal) return [];
  return [{
    soort: "opbouw",
    melding: `Van ${calc.formatDateNL(zwaarste.van)} tot en met ${calc.formatDateNL(zwaarste.tot)} staat er ongeveer ${zwaarste.totaal} punten belasting. Je bent nu ongeveer ${grens.gewend} per week gewend, dus dat is een grote stap.`,
    opdracht:
      `Van ${zwaarste.van} tot en met ${zwaarste.tot} telt de planning op tot ongeveer ${zwaarste.totaal} punten, terwijl de cliënt nu ongeveer ${grens.gewend} per week gewend is. ` +
      `Breng die week terug tot hooguit ${grens.maximaal}: kortere of rustigere sessies, minder sets, of een sessie minder. Laat vaste krachtdagen en vastgezette sessies staan, tenzij de cliënt er zelf om vroeg.`,
  }];
}

/**
 * @param {Array} voorstellen  krachtVoorstel uit het antwoord
 * @param {Array} cardio       cardioVoorstel uit het antwoord
 * @param {object} context
 * @param {Array} context.workoutLogs  nieuwste eerst
 * @param {Array} context.planning     wat er al gepland staat
 * @param {function} context.datumVan  van "zaterdag 2026-12-26" naar een datum
 * @param {Array} [context.reeks]        belasting per dag; zonder wordt de opbouw niet nagekeken
 * @param {object} [context.gebruikelijk] eigen mediaan van RPE en duur bij kracht
 * @param {Array} [context.evenementen]  datums die zwaar mogen zijn
 * @returns {Array<{soort, melding, opdracht}>}  melding is voor de sporter, opdracht voor de coach
 */
function controleerVoorstel(voorstellen, cardio, { workoutLogs = [], planning = [], datumVan, ...rest }) {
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
  punten.push(
    ...gewichtssprongen(nieuw, workoutLogs),
    ...benenVoorIntervallen(nieuw, blijft, cardio || [], planning, { workoutLogs, datumVan }),
    ...teSnelOpbouwen(voorstellen, cardio, planning, { ...rest, datumVan })
  );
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

module.exports = { controleerVoorstel, zonderOnterechteNul };
