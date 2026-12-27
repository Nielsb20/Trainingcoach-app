/**
 * Small helpers that only the interface needs.
 *
 * These used to sit at the bottom of calculations.js, which made that file a
 * near-copy of the server's calculation core plus three extras — and the
 * "keep the two in sync by hand" rule quietly did not apply to the tail.
 * calculations.js is now generated from the server copy, so anything that
 * exists only in the browser lives here instead.
 */

/** Client-side id for a record the user just created. */
export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Best guess at which part of the day it is, used to prefill the log form. */
export function defaultTimeOfDay() {
  const h = new Date().getHours();
  if (h < 12) return "ochtend";
  if (h < 18) return "middag";
  return "avond";
}

export function timeOfDayLabel(id) {
  const map = { ochtend: "Ochtend", middag: "Middag", avond: "Avond" };
  return map[id] || null;
}

/** Een getal zoals we het in het Nederlands schrijven: 33,7 in plaats van 33.7. */
export const komma = (n) => String(n).replace(".", ",");

/** Een doelgewicht bij een krachtoefening: 0 is niet "niets", maar je eigen gewicht. */
export const gewichtTekst = (w) => (Number(w) === 0 ? "eigen gewicht" : `${komma(w)} kg`);

/** Een vorm of verandering met zijn teken: +5, −12, 0. */
export const metTeken = (n) => `${Math.round(n) > 0 ? "+" : Math.round(n) < 0 ? "−" : ""}${Math.abs(Math.round(n))}`;

/**
 * Rekent het herstel nog met de nacht van gisteren? Fitheid en vermoeidheid
 * gaan om middernacht een dag verder, je nacht komt pas later binnen.
 */
export function zonderVannacht(herstel, vandaag) {
  if (!herstel) return false;
  const slaap = herstel.onderdelen.find((o) => o.id === "slaap");
  return slaap ? slaap.datum < vandaag : herstel.onderdelen.every((o) => o.datum < vandaag);
}

/** Vorm in woorden; dezelfde grenzen als op de meter van Vandaag. */
export const vormNaam = (tsb) => (tsb < -30 ? "zwaar belast" : tsb < -10 ? "licht belast" : tsb <= 5 ? "in balans" : "fris");

/** 2026-12-26 -> "26 dec" */
/** "za 26 dec", voor een lijst binnen één week. */
export const dagKort = (d) => new Date(d + "T00:00:00").toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });
export const datumKort = (d) => new Date(d + "T00:00:00").toLocaleDateString("nl-NL", { day: "numeric", month: "short" });

export const setTekst = (s) => (s.weight ? `${komma(s.weight)} kg × ${s.reps}` : `${s.reps}×`);

/** Gelijke sets in dezelfde vorm als het plan, zodat je ze in één oogopslag naast elkaar legt. */
export function setsTekst(sets) {
  const [eerste] = sets;
  const gelijk = sets.length > 1 && sets.every((s) => s.weight === eerste.weight && s.reps === eerste.reps);
  if (!gelijk) return sets.map(setTekst).join(", ");
  return `${sets.length} × ${eerste.reps}${eerste.weight ? ` op ${komma(eerste.weight)} kg` : ""}`;
}

/** Het verschil van een oefening, zoals oefeningVoortgang het geeft. */
export const verschilTekst = (o) =>
  o.verschil === null ? "eerste keer"
    : o.verschil === 0 ? "gelijk"
      : `${o.verschil > 0 ? "+" : "−"}${komma(Math.abs(o.verschil))} ${o.eenheid}`;
