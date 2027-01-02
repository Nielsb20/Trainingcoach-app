/**
 * dashboard.js — de getallen achter de tegels op Vandaag.
 *
 * Los van het scherm, want hier zit wat er fout kan gaan: weken die op maandag
 * beginnen, dagen zonder training die wel moeten meetellen, en ritten zonder
 * afstand (binnen, in ERG-modus).
 */
import { baseSportOf, computeAvgSpeedKmh, computeSessionLoads, subTypeLabel, surfaceLabel, toDateStr, WEEKDAYS } from "./calculations";

export const getal = (n, decimalen = 0) =>
  n.toLocaleString("nl-NL", { minimumFractionDigits: decimalen, maximumFractionDigits: decimalen });

/** 84 -> "1u24" */
export const duur = (min) => `${Math.floor(Math.round(min) / 60)}u${String(Math.round(min) % 60).padStart(2, "0")}`;

export function plusDagen(datum, n) {
  const d = new Date(datum + "T00:00:00");
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

// Via Math.round, want de nacht waarin de klok verspringt duurt geen 24 uur.
export const dagenTussen = (van, tot) =>
  Math.round((new Date(tot + "T00:00:00") - new Date(van + "T00:00:00")) / 864e5);

export const maandagVan = (datum) => plusDagen(datum, -((new Date(datum + "T00:00:00").getDay() + 6) % 7));

/** "vandaag", "gisteren", "op zondag" of "op 3 december", altijd terugkijkend. */
export function wanneer(datum, vandaag) {
  const n = dagenTussen(datum, vandaag);
  if (n === 0) return "vandaag";
  if (n === 1) return "gisteren";
  const d = new Date(datum + "T00:00:00");
  if (n < 7) return "op " + WEEKDAYS[(d.getDay() + 6) % 7].toLowerCase();
  return "op " + d.toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
}

const som = (lijst, veld) => lijst.reduce((s, x) => s + (x[veld] || 0), 0);

/** De sport zoals hij in de app heet. baseSportOf kent alleen fietsen en hardlopen. */
export const sportVan = (type) => baseSportOf(type) || type || "Anders";

/** Een krachtdag heet vaak naar zijn weekdag, en "Dinsdag" op een zaterdag zegt niets. */
export function krachtNaam(naam) {
  if (!naam || WEEKDAYS.some((w) => w.toLowerCase() === naam.trim().toLowerCase())) return "Kracht";
  return /kracht/i.test(naam) ? naam : `Kracht: ${naam}`;
}

/** De laatste training, welke sport ook; op dezelfde dag de langste. */
export function laatsteTraining(cardioLogs, workoutLogs) {
  const alles = [
    ...cardioLogs.map((log) => ({ log, date: log.date, sport: sportVan(log.type), minuten: log.duration_min || 0 })),
    ...workoutLogs.map((log) => ({ log, date: log.date, sport: "Kracht", minuten: log.durationMin || 0 })),
  ];
  return alles.reduce((best, x) => (!best || x.date > best.date || (x.date === best.date && x.minuten > best.minuten) ? x : best), null);
}

/**
 * Hoeveel dagen het geleden is dat je in dezelfde sport verder kwam dan in deze sessie, of null als
 * er niet genoeg geschiedenis is om dat te kunnen zeggen.
 */
export function langsteSinds(cardioLogs, rit) {
  if (!rit?.distance_km) return null;
  const eerder = cardioLogs.filter((c) => sportVan(c.type) === sportVan(rit.type) && c.date < rit.date && c.distance_km);
  if (!eerder.length) return null;
  const verder = eerder.filter((c) => c.distance_km >= rit.distance_km).map((c) => c.date);
  const grens = verder.length ? verder.reduce((a, b) => (a > b ? a : b)) : eerder.map((c) => c.date).reduce((a, b) => (a < b ? a : b));
  return dagenTussen(grens, rit.date);
}

/** Alle sporten in de cardiologs, de vaakst gelogde eerst. */
export function sportenIn(cardioLogs) {
  const aantal = new Map();
  cardioLogs.forEach((c) => aantal.set(sportVan(c.type), (aantal.get(sportVan(c.type)) || 0) + 1));
  return [...aantal].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([sport]) => sport);
}

/**
 * Trainingen per sport over de laatste `dagen` dagen, vandaag meegeteld.
 * Bij kracht is de duur optioneel: minuten is null als hij nergens is ingevuld.
 * Elke sport krijgt zijn eigen maat: kilometers, of bij kracht het totaal getilde gewicht.
 */
export function perSport(cardioLogs, workoutLogs, vandaag, dagen = 28) {
  const vanaf = plusDagen(vandaag, 1 - dagen);
  const recent = (x) => x.date >= vanaf && x.date <= vandaag;
  const sporten = new Map();
  for (const c of cardioLogs.filter(recent)) {
    const s = sportVan(c.type);
    const rij = sporten.get(s) || { sport: s, aantal: 0, minuten: 0, km: 0 };
    rij.aantal += 1;
    rij.minuten += c.duration_min || 0;
    rij.km += c.distance_km || 0;
    sporten.set(s, rij);
  }
  const kracht = workoutLogs.filter(recent);
  if (kracht.length) {
    const metTijd = kracht.filter((w) => w.durationMin);
    sporten.set("Kracht", {
      sport: "Kracht", aantal: kracht.length, zonderTijd: kracht.length - metTijd.length,
      minuten: metTijd.length ? som(metTijd, "durationMin") : null, kg: kracht.reduce((s, w) => s + getild(w), 0),
    });
  }
  return [...sporten.values()].sort((a, b) => b.aantal - a.aantal || a.sport.localeCompare(b.sport));
}

/** De trainingen die perSport telt, nieuwste eerst. */
export function trainingenIn(cardioLogs, workoutLogs, vandaag, dagen) {
  const vanaf = plusDagen(vandaag, 1 - dagen);
  return [
    ...cardioLogs.map((log) => ({ log, sport: sportVan(log.type) })),
    ...workoutLogs.map((log) => ({ log, sport: "Kracht" })),
  ].filter(({ log }) => log.date >= vanaf && log.date <= vandaag).sort((a, b) => (a.log.date > b.log.date ? -1 : a.log.date < b.log.date ? 1 : 0));
}

/** Wat je van een cardiotraining wilt weten, op één regel; wat er niet is valt weg. */
export function cardioRegel(c) {
  const snelheid = computeAvgSpeedKmh(c.distance_km, c.duration_min);
  return [
    c.duration_min && `${Math.round(c.duration_min)} min`,
    c.distance_km && `${getal(c.distance_km, 1)} km`,
    snelheid && `${getal(snelheid, 1)} km/u`,
    c.avg_power && `${Math.round(c.avg_power)} W`,
    c.avg_hr && `${Math.round(c.avg_hr)} bpm`,
    c.rpe && `RPE ${String(c.rpe).replace(".", ",")}`,
    subTypeLabel(c.subType),
    surfaceLabel(c.surface),
  ].filter(Boolean).join(" · ");
}

/** Gemiddelde snelheid in km/u over de trainingen met een afstand én een duur, of null. */
export function snelheidVan(logs) {
  const mee = logs.filter((c) => c.distance_km && c.duration_min);
  return mee.length ? som(mee, "distance_km") / (som(mee, "duration_min") / 60) : null;
}

/** Hardlopers rekenen in minuten per kilometer, de rest in km/u. */
export function tempoTekst(sport, kmu) {
  if (sport !== "Hardlopen") return `${getal(kmu, 1)} km/u`;
  const sec = Math.round(3600 / kmu);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")} /km`;
}

/**
 * Per sport de laatste vier weken naast de vier weken ervoor, de laatst gedane
 * sport bovenaan. In kilometers, of in minuten als er in een van beide periodes
 * een training zonder afstand zit: anders lijkt een rit binnen op stilstand.
 * `verschil` is null als je de sport toen nog niet deed.
 */
export function sportVoortgang(cardioLogs, vandaag) {
  const nuVanaf = plusDagen(vandaag, -27);
  const toenVanaf = plusDagen(vandaag, -55);
  return sportenIn(cardioLogs).map((sport) => {
    const alle = cardioLogs.filter((c) => sportVan(c.type) === sport && c.date <= vandaag);
    const nu = alle.filter((c) => c.date >= nuVanaf);
    const toen = alle.filter((c) => c.date >= toenVanaf && c.date < nuVanaf);
    const inKm = [...nu, ...toen].every((c) => c.distance_km);
    const veld = inKm ? "distance_km" : "duration_min";
    return {
      sport, aantal: nu.length, maat: inKm ? "km" : "min", nu: som(nu, veld),
      datum: alle.reduce((m, c) => (c.date > m ? c.date : m), ""),
      verschil: alle.some((c) => c.date < nuVanaf) ? som(nu, veld) - som(toen, veld) : null,
    };
  }).filter((r) => r.datum).sort((a, b) => (a.datum > b.datum ? -1 : a.datum < b.datum ? 1 : 0));
}

/** Gewicht keer herhalingen, over alle sets. */
export const getild = (log) =>
  Math.round((log.exercises || []).flatMap((e) => e.sets || []).reduce((s, x) => s + (x.weight || 0) * (x.reps || 0), 0));

/**
 * sRPE (minuten × RPE) omgerekend naar de punten van je vorm: uren × RPE × 10.
 * Op het scherm heet overal hetzelfde getal "belasting"; zie computeStrengthLoad.
 */
export const srpePunten = (sRpe) => (sRpe == null ? null : Math.round(sRpe / 6));

/** Zo heet bewegen buiten je trainingen om, naast de sporten. */
export const ACTIEF = "Actief overdag";

/**
 * De belasting per week (maandag tot en met zondag), met de trainingen erachter.
 * `aantal` weken tot en met de week van `vandaag`, oudste eerst; de zwaarste
 * training van een week staat voorop. Normaal is als overal het gemiddelde van
 * de vier weken ervoor, ook als daar een lege week tussen zit. Met `dagActief`
 * (uit useDagactiviteit) telt mee wat je buiten je trainingen om deed.
 */
export function belastingPerWeek({ cardioLogs, workoutLogs, profiel, dagActief = [], vandaag, aantal = 12 }) {
  const actief = (maandag) => som(dagActief.filter((d) => maandagVan(d.datum) === maandag), "punten");
  const alle = computeSessionLoads({ cardioLogs, workoutLogs, profiel })
    .map((t) => ({ ...t, sport: t.kracht ? "Kracht" : sportVan(t.log.type), week: maandagVan(t.log.date) }));
  const totaal = (maandag) => som(alle.filter((t) => t.week === maandag), "punten") + actief(maandag);
  const ma = maandagVan(vandaag);
  return Array.from({ length: aantal }, (_, i) => {
    const van = plusDagen(ma, 7 * (i - aantal + 1));
    const sessies = alle.filter((t) => t.week === van).sort((a, b) => (b.punten ?? -1) - (a.punten ?? -1) || (a.log.date < b.log.date ? -1 : 1));
    const perSport = {};
    sessies.forEach((t) => { if (t.punten) perSport[t.sport] = (perSport[t.sport] || 0) + t.punten; });
    if (actief(van)) perSport[ACTIEF] = actief(van);
    return {
      van, tot: plusDagen(van, 6), lopend: van === ma, sessies, perSport, punten: totaal(van),
      normaal: Math.round([7, 14, 21, 28].reduce((s, n) => s + totaal(plusDagen(van, -n)), 0) / 4) || null,
    };
  });
}

/** Waar de punten van één training uit komen, in gewone woorden. */
export function belastingBron({ methode, intensiteit, duur: minuten, rpe, geschat, kracht }) {
  const min = minuten && `${Math.round(minuten)} min`;
  const pct = intensiteit != null && `${Math.round(intensiteit * 100)}%`;
  if (!methode) return kracht ? "telt niet mee: duur of RPE ontbreekt" : "telt niet mee: geen duur, vermogen, hartslag of RPE";
  if (methode === "vermogen") return `${min} op ${pct} van je FTP`;
  if (methode.startsWith("vermogen")) return `${min} op ${pct} van je FTP, vermogen geschat door Strava`;
  if (methode === "tempo") return `${min} op ${pct} van je drempeltempo`;
  if (methode === "hartslag (dagmeting)") return `${min}, hartslag uit de dagmeting van Garmin, boven rust op ${pct} van je drempel`;
  if (methode === "hartslag (eigen mediaan)") return `${min}, geschat met je gewone wandelhartslag, boven rust op ${pct} van je drempel`;
  if (methode.startsWith("hartslag")) return `${min}, hartslag boven rust op ${pct} van je drempel`;
  return `${min} op RPE ${String(rpe).replace(".", ",")}${geschat ? ", deels je gewone waarde" : ""}`;
}

/** Wat je van een krachttraining wilt weten, op één regel; wat er niet is valt weg. */
export const krachtRegel = (l) => [
  l.durationMin && `${l.durationMin} min`,
  getild(l) > 0 && `${getal(getild(l))} kg getild`,
  l.rpe != null && `RPE ${String(l.rpe).replace(".", ",")}`,
  l.hartslag && `${l.hartslag.gemiddeld} bpm`,
].filter(Boolean).join(" · ");

/** De beste set: het zwaarste gewicht, en daarbinnen de meeste herhalingen. */
const besteSet = (oefening) =>
  (oefening.sets || []).map((s) => ({ kg: s.weight || 0, herh: s.reps || 0 }))
    .reduce((a, b) => (!a || b.kg > a.kg || (b.kg === a.kg && b.herh > a.herh) ? b : a), null);

/**
 * Per oefening de beste set van een krachttraining, naast de beste set van de
 * vorige keer dat je die oefening deed. `verschil` is in kilo's, of in
 * herhalingen als het gewicht gelijk bleef; null als er geen vorige keer is.
 * Wat veranderde staat voorop, want dat is wat je wilt weten.
 */
export function krachtVergelijking(log, workoutLogs) {
  const sleutel = (naam) => (naam || "").trim().toLowerCase();
  const eerder = workoutLogs.filter((w) => w.id !== log.id && w.date < log.date).sort((a, b) => (a.date > b.date ? -1 : 1));
  const rang = (o) => (o.verschil > 0 ? 0 : o.verschil < 0 ? 1 : o.verschil === null ? 2 : 3);
  return (log.exercises || []).filter((e) => e.sets?.length).map((e) => {
    const nu = besteSet(e);
    const toen = eerder.map((w) => (w.exercises || []).find((x) => sleutel(x.name) === sleutel(e.name) && x.sets?.length)).find(Boolean);
    const vorige = toen ? besteSet(toen) : null;
    const inKg = vorige && vorige.kg !== nu.kg;
    return {
      naam: e.name, ...nu, eenheid: inKg ? "kg" : "herh.",
      verschil: vorige ? Math.round((inKg ? nu.kg - vorige.kg : nu.herh - vorige.herh) * 100) / 100 : null,
    };
  }).sort((a, b) => rang(a) - rang(b));
}

/** De langste afstand in een sport van de laatste `dagen` dagen, of 0. */
export function langsteAfstand(cardioLogs, sport, vandaag, dagen = 28) {
  const vanaf = plusDagen(vandaag, 1 - dagen);
  return cardioLogs.filter((c) => sportVan(c.type) === sport && c.date >= vanaf && c.date <= vandaag).reduce((m, c) => Math.max(m, c.distance_km || 0), 0);
}

/** De afstand van een evenement, uit het doel of de naam: "235 km uitrijden" -> 235. */
export function afstandVan(evenement) {
  const m = /(\d+(?:[.,]\d+)?)\s*km\b/i.exec(`${evenement?.target || ""} ${evenement?.name || ""}`);
  return m ? Number(m[1].replace(",", ".")) : null;
}

/** Dagen sinds de laatste training van welke soort ook, of null. */
export function dagenRust(cardioLogs, workoutLogs, vandaag) {
  const laatste = [...cardioLogs, ...workoutLogs].map((x) => x.date).filter((d) => d <= vandaag).sort().at(-1);
  return laatste ? dagenTussen(laatste, vandaag) : null;
}

/**
 * De week van dag tot dag: wat er gepland stond, en wat je daarbuiten deed.
 * Een geplande krachttraining telt als gedaan zodra er die dag kracht gelogd is.
 */
export function weekritme(plans, cardioLogs, workoutLogs, vandaag) {
  const ma = maandagVan(vandaag);
  return Array.from({ length: 7 }, (_, i) => {
    const datum = plusDagen(ma, i);
    const kracht = workoutLogs.filter((w) => w.date === datum);
    const cardio = cardioLogs.filter((c) => c.date === datum);
    const sessies = plans
      .filter((p) => p.date === datum && ["gepland", "gedaan", "overgeslagen"].includes(p.status))
      .map((p) => ({
        id: p.id,
        naam: p.discipline === "kracht" ? krachtNaam(p.type) : p.type,
        uitleg: p.description || "",
        status: p.status !== "gedaan" && p.discipline === "kracht" && kracht.length ? "gedaan" : p.status,
        kracht: p.discipline === "kracht",
        gepland: true,
        // Wat je deed, zodat je vanaf hier meteen bij de analyse komt.
        logId: p.completedCardioLogId ?? (p.discipline === "kracht" ? kracht[0]?.id : p.status === "gedaan" ? cardio[0]?.id : null) ?? null,
      }));
    // Alleen wat niet al bij een afgevinkte sessie hoort, anders staat het er twee keer.
    const alGeteld = new Set(sessies.filter((s) => !s.kracht).map((s) => s.logId));
    cardio.filter((c) => !alGeteld.has(c.id)).forEach((c) => sessies.push({
      id: c.id, logId: c.id, naam: c.type, status: "gedaan", kracht: false, gepland: false,
      uitleg: [c.distance_km ? `${getal(c.distance_km, 1)} km` : null, c.duration_min ? duur(c.duration_min) : null].filter(Boolean).join(" · "),
    }));
    if (!sessies.some((s) => s.kracht)) {
      kracht.forEach((w) => sessies.push({ id: w.id, logId: w.id, naam: krachtNaam(w.dayName), uitleg: w.durationMin ? duur(w.durationMin) : "", status: "gedaan", kracht: true, gepland: false }));
    }
    return { datum, sessies };
  });
}

/**
 * Een route zoals Strava hem levert (Google's gecodeerde polylijn) als punten
 * in een vierkant van 100 bij 100, met het noorden boven.
 */
export function routePunten(gecodeerd, marge = 6) {
  if (!gecodeerd) return null;
  const punten = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const lees = () => {
    let uit = 0;
    let schuif = 0;
    let b;
    do {
      b = gecodeerd.charCodeAt(i++) - 63;
      uit |= (b & 0x1f) << schuif;
      schuif += 5;
    } while (b >= 0x20);
    return uit & 1 ? ~(uit >> 1) : uit >> 1;
  };
  while (i < gecodeerd.length) {
    lat += lees();
    lon += lees();
    punten.push([lon / 1e5, lat / 1e5]);
  }
  if (punten.length < 2) return null;
  // Een lengtegraad is bij ons korter dan een breedtegraad; zonder correctie
  // wordt elke route te breed.
  const krimp = Math.cos((punten[0][1] * Math.PI) / 180);
  const xs = punten.map((p) => p[0] * krimp);
  const ys = punten.map((p) => -p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const schaal = (100 - 2 * marge) / (Math.max(maxX - minX, maxY - minY) || 1);
  return xs.map((x, k) => [
    50 + (x - (minX + maxX) / 2) * schaal,
    50 + (ys[k] - (minY + maxY) / 2) * schaal,
  ]);
}

const oefeningSleutel = (naam) => (naam || "").trim().toLowerCase();

/** Elke keer dat je een oefening deed, nieuwste eerst, met de beste set en alle sets. */
export function kerenVan(workoutLogs, naam) {
  return workoutLogs.flatMap((log) => {
    const e = (log.exercises || []).find((x) => oefeningSleutel(x.name) === oefeningSleutel(naam) && x.sets?.length);
    return e ? [{ id: log.id, datum: log.date, rpe: log.rpe ?? null, sets: e.sets, ...besteSet(e) }] : [];
  }).sort((a, b) => (a.datum > b.datum ? -1 : 1));
}

/**
 * Per oefening die je hebt gelogd: de beste set van de laatste keer, en hoeveel
 * dat scheelt met minstens vier weken eerder. Korter geleden zegt weinig over
 * vooruitgang; is er niets van zo lang terug, dan telt je allereerste keer.
 * `verschil` is null na één keer. De laatst gedane oefening staat bovenaan.
 */
export function oefeningVoortgang(workoutLogs) {
  const namen = new Map();
  for (const log of [...workoutLogs].sort((a, b) => (a.date > b.date ? -1 : 1))) {
    for (const e of log.exercises || []) {
      const sleutel = oefeningSleutel(e.name);
      if (sleutel && e.sets?.length && !namen.has(sleutel)) namen.set(sleutel, e.name);
    }
  }
  return [...namen.values()].map((naam) => {
    const keren = kerenVan(workoutLogs, naam);
    const nu = keren[0];
    const toen = keren.length < 2 ? null : keren.find((k) => dagenTussen(k.datum, nu.datum) >= 28) || keren[keren.length - 1];
    const inKg = toen && toen.kg !== nu.kg;
    return {
      naam, datum: nu.datum, kg: nu.kg, herh: nu.herh, sinds: toen?.datum ?? null, eenheid: inKg ? "kg" : "herh.",
      verschil: toen ? Math.round((inKg ? nu.kg - toen.kg : nu.herh - toen.herh) * 100) / 100 : null,
    };
  });
}
