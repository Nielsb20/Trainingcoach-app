/**
 * Herstel in één oogopslag: per meetwaarde de laatste nacht tegen je eigen
 * normale bereik.
 *
 * De hersteltab had één grafiek met zes lijnen op twee assen. Daar stond alles
 * in, maar "is vannacht afwijkend?" kon je er niet uit aflezen zonder de
 * legenda te ontcijferen. Een tegel per waarde met een band voor wat normaal
 * is voor jóu beantwoordt die vraag direct, en Vandaag gebruikt dezelfde
 * uitkomst voor de melding bovenaan.
 *
 * De drempels zijn die van de coach (zie coachPrompt en de signaaldetectie op
 * de server): één nacht telt bij een forse uitschieter, een kleinere afwijking
 * pas als het weekgemiddelde hem ook laat zien. Zo zegt het scherm hetzelfde
 * als het advies.
 */

import { eigenNormaal } from "./calculations";

const BASIS_DAGEN = 28;
const MIN_BASIS = 5;

const gemiddelde = (v) => v.reduce((a, b) => a + b, 0) / v.length;

/** 437 -> "7u17" */
export const minutenAlsDuur = (min) =>
  min === null || min === undefined ? "–" : `${Math.floor(min / 60)}u${String(Math.round(min % 60)).padStart(2, "0")}`;

/** Eerst afronden, dan aftrekken: anders klopt het verschil niet met de getallen die ernaast staan. */
const verschilMetNormaal = ({ laatste, basis }) => {
  const d = Math.round(laatste) - Math.round(basis);
  return d === 0 ? "gelijk aan normaal" : `${d > 0 ? "+" : "−"}${Math.abs(d)} t.o.v. normaal`;
};

const METRIEKEN = [
  {
    id: "hartslag",
    // De nachtwaarde als het apparaat die levert: die ligt vast zodra je
    // wakker bent, de dagwaarde zakt nog als je een uur stilzit.
    veld: (logs) => (logs.some((l) => l.sleepingHr != null) ? "sleepingHr" : "restingHr"),
    label: (veld) => (veld === "sleepingHr" ? "Nachthartslag" : "Rusthartslag"),
    eenheid: "bpm",
    richting: "hoger",
    signaal: ({ laatste, basis, week }) => laatste >= basis + 10 || (week !== null && week >= basis + 5),
    verschil: verschilMetNormaal,
  },
  {
    id: "hrv",
    veld: () => "hrvMs",
    label: () => "HRV",
    eenheid: "ms",
    richting: "lager",
    signaal: ({ laatste, basis, week }) => laatste <= basis * 0.8 || (week !== null && week <= basis * 0.9),
    verschil: verschilMetNormaal,
  },
  {
    id: "slaap",
    veld: () => "sleepMinutes",
    label: () => "Slaap",
    eenheid: "",
    richting: "lager",
    formatteer: minutenAlsDuur,
    // Slaap je heel regelmatig, dan is een kwartier korter nog geen signaal.
    // Dezelfde ondergrens als in je vorm (computeRecoveryEffect).
    signaal: ({ laatste, basis, sd }) => laatste < basis - 1.5 * Math.max(sd, 55),
    verschil: ({ laatste, basis }) => {
      const d = Math.round(laatste - basis);
      if (Math.abs(d) < 10) return "normaal";
      return `${d > 0 ? "+" : "−"}${minutenAlsDuur(Math.abs(d))} t.o.v. normaal`;
    },
  },
  {
    id: "score",
    veld: () => "sleepScore",
    label: () => "Slaapscore",
    eenheid: "",
    richting: "lager",
    hoogste: 100,
    // Garmin maakt hem uit duur, hartslag en HRV; die waarschuwen hierboven al.
    signaal: () => false,
    verschil: verschilMetNormaal,
  },
];

/**
 * @param {Array} logs  herstellogs, in willekeurige volgorde
 * @returns {{datum: string, tegels: Array, signalen: Array}|null}
 */
export function herstelOverzicht(logs) {
  if (!Array.isArray(logs) || logs.length === 0) return null;
  const oplopend = [...logs].sort((a, b) => (a.date > b.date ? 1 : -1));

  const tegels = [];
  for (const m of METRIEKEN) {
    const veld = m.veld(oplopend);
    const metWaarde = oplopend.filter((l) => l[veld] !== null && l[veld] !== undefined);
    if (metWaarde.length < MIN_BASIS + 1) continue;

    const laatsteLog = metWaarde[metWaarde.length - 1];
    const basisReeks = metWaarde.slice(-(BASIS_DAGEN + 1), -1).map((l) => l[veld]);
    if (basisReeks.length < MIN_BASIS) continue;
    const laatste = laatsteLog[veld];
    const { normaal: basis, spreiding: sd } = eigenNormaal(basisReeks);
    const weekReeks = metWaarde.slice(-7).map((l) => l[veld]);
    const week = weekReeks.length >= 3 ? gemiddelde(weekReeks) : null;
    const ctx = { laatste, basis, sd, week };

    // De band rond je normaal: ± hoe ver je er meestal vanaf zit, en minstens een
    // beetje breed zodat een heel stabiele reeks geen streep wordt.
    const marge = Math.max(sd, basis * 0.02);
    const toon = (v) => (m.formatteer ? m.formatteer(v) : String(Math.round(v)));

    tegels.push({
      id: m.id,
      label: m.label(veld),
      eenheid: m.eenheid,
      datum: laatsteLog.date,
      waarde: toon(laatste),
      verschil: m.verschil(ctx),
      afwijkend: m.signaal(ctx),
      band: [basis - marge, basis + marge],
      normaal: toon(basis),
      bereik: `${toon(basis - marge)} tot ${toon(Math.min(basis + marge, m.hoogste ?? Infinity))}`,
      reeks: metWaarde.slice(-30).map((l) => l[veld]),
    });
  }
  if (tegels.length === 0) return null;

  return {
    datum: tegels.map((t) => t.datum).sort().at(-1),
    tegels,
    signalen: tegels.filter((t) => t.afwijkend),
  };
}

const FASEN = [["deepSleepMin", "diep"], ["lightSleepMin", "licht"], ["remSleepMin", "REM"], ["awakeMin", "wakker"]];

/**
 * De laatste nacht naast je gewone nacht.
 * `normaal` is je middelste nacht van de vier weken ervoor, of null bij te weinig nachten.
 * @returns {{datum, minuten, normaal, fasen: Array}|null}
 */
export function slaapOverzicht(logs) {
  const nachten = (logs || []).filter((l) => l.sleepMinutes).sort((a, b) => (a.date > b.date ? 1 : -1));
  const laatste = nachten.at(-1);
  if (!laatste) return null;
  const basis = nachten.slice(-(BASIS_DAGEN + 1), -1).map((l) => l.sleepMinutes);
  return {
    datum: laatste.date,
    minuten: laatste.sleepMinutes,
    normaal: basis.length >= MIN_BASIS ? Math.round(eigenNormaal(basis).normaal) : null,
    fasen: laatste.deepSleepMin != null || laatste.remSleepMin != null
      ? FASEN.map(([veld, naam]) => ({ naam, minuten: laatste[veld] || 0 })).filter((f) => f.minuten) : [],
  };
}
