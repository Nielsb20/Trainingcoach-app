/**
 * adviesPunten.js — wat er vandaag voor jou uitspringt, in hooguit drie zinnen.
 *
 * Gewone rekenregels en geen AI, zodat het elke dag klopt en niets kost. Het
 * belangrijkste staat eerst: je lijf, dan je planning, dan je doel. Een punt
 * komt er alleen in als je er iets mee kunt.
 */
import { daysUntil } from "./calculations";
import { metTeken } from "./uiHelpers";
import { afstandVan, dagenTussen, getal, langsteAfstand, maandagVan, plusDagen } from "./dashboard";

const DAGEN_ZONDER_KRACHT = 8;
const SPORT_VAN_EVENEMENT = { Wielerevenement: "Fietsen", Hardloopwedstrijd: "Hardlopen" };
const LANGSTE = { Fietsen: "langste rit", Hardlopen: "langste loop" };

const dag = (d) => new Date(d + "T00:00:00").toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });

export function adviesPunten({ vandaag, herstel, vorm, vooruit, pauze, plans = [], workoutLogs = [], cardioLogs = [], evenement, krachtInSchema, dagActief = [] }) {
  const punten = [];
  const vers = herstel && herstel.datum >= plusDagen(vandaag, -1);
  const zet = (id, tekst, naar) => punten.push({ id, tekst, naar });

  if (vers && herstel.signalen.length) {
    const wat = herstel.signalen.map((s) => `${s.label} ${s.waarde}${s.eenheid && s.eenheid !== "max" ? ` ${s.eenheid}` : ""}`).join(", ");
    zet("herstel", `Je lijf is nog niet hersteld (${wat}). Houd het vandaag licht of neem rust.`, ["voortgang", "herstel"]);
  } else if (vorm?.totaal < -30) {
    zet("vorm", `Je vorm is ${metTeken(vorm.totaal)}, dus je bent flink vermoeid. Kies vandaag rust of iets heel lichts.`, ["voortgang", "belasting"]);
  } else if (vers && !pauze) {
    zet("herstel", herstel.datum < vandaag
      ? "Je nacht van vannacht is nog niet binnen. Gisteren was je herstel normaal."
      : "Je slaap en herstel zijn normaal. Je kunt je plan gewoon volgen.", ["voortgang", "herstel"]);
  }
  const vraag = dagActief.filter((d) => d.controleren && d.datum >= plusDagen(vandaag, -6)).at(-1);
  if (vraag) {
    zet("actief", `Je was ${vraag.datum === vandaag ? "vandaag" : dag(vraag.datum)} actief, maar je nachthartslag was al hoger dan normaal. Geef aan of het meetelt of dat je ziek was.`,
      ["voortgang", vraag.datum >= maandagVan(vandaag) ? "week" : "belasting"]);
  }
  if (pauze) return punten;

  if (vooruit?.teVeel) {
    zet("planning", `Vanaf ${dag(vooruit.teVeel.van)} staat er een week die veel zwaarder is dan je gewend bent. Schrap of verkort daar iets.`, ["planning"]);
  }

  const kracht = workoutLogs.map((w) => w.date).filter((d) => d <= vandaag).sort().at(-1);
  // Een krachttraining die je later in de week alsnog deed is niet gemist.
  const gemist = plans.filter((p) => p.status === "overgeslagen" && p.date >= maandagVan(vandaag) && p.date <= vandaag
    && !(p.discipline === "kracht" && kracht >= p.date)).length;
  if (gemist >= 2) {
    zet("gemist", `Je sloeg deze week ${gemist} trainingen over. Haal ze niet in, ga gewoon verder met wat er staat.`, ["planning"]);
  }

  if (krachtInSchema && kracht && dagenTussen(kracht, vandaag) >= DAGEN_ZONDER_KRACHT) {
    const volgende = plans.filter((p) => p.discipline === "kracht" && p.status === "gepland" && p.date >= vandaag).map((p) => p.date).sort()[0];
    zet("kracht", `Je laatste krachttraining is ${dagenTussen(kracht, vandaag)} dagen geleden. ${
      volgende ? `De volgende staat ${volgende === vandaag ? "vandaag" : `op ${dag(volgende)}`}.` : "Er staat er ook geen gepland."}`,
    ["planning"]);
  }

  const sport = SPORT_VAN_EVENEMENT[evenement?.type];
  const doel = sport && afstandVan(evenement);
  if (doel) {
    const langste = langsteAfstand(cardioLogs, sport, vandaag);
    const over = daysUntil(evenement.date);
    if (over > 14 && langste < doel * 0.6) {
      zet("doel", `Nog ${over} dagen tot ${evenement.name}. Je ${LANGSTE[sport]} van de laatste vier weken was ${getal(langste, 1)} van de ${getal(doel)} km.`, ["voortgang", "belasting"]);
    }
  }
  return punten.slice(0, 3);
}

/** De eerste zinnen van een lang antwoord, op een zinsgrens. Een punt in "z1." of "24 dec." telt niet als einde zonder hoofdletter erna. */
export function eersteZinnen(tekst, aantal = 2) {
  return (tekst || "").trim().split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, aantal).join(" ");
}

/** Hoe zwaar de laatste zeven dagen waren tegen je gemiddelde week van de vier weken ervoor. */
export function weekVergelijking(reeks) {
  if (!reeks || reeks.length < 35) return null;
  const som = (van, tot) => reeks.slice(van, tot).reduce((s, d) => s + d.tss, 0);
  const nu = som(-7);
  const gewoon = som(-35, -7) / 4;
  if (!gewoon) return null;
  const deel = nu / gewoon;
  const woord = deel >= 1.3 ? "zwaarder dan" : deel <= 0.7 ? "lichter dan" : "ongeveer even zwaar als";
  return `De laatste 7 dagen waren ${woord} je gemiddelde week van de maand ervoor.`;
}
