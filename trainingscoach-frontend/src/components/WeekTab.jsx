import { useEffect, useState } from "react";
import { CalendarDays, Loader2, Palmtree } from "lucide-react";
import * as api from "../api/client";
import BelastingDetail from "./BelastingDetail";
import ActiefDetail from "./ActiefDetail";
import useDagactiviteit from "../lib/useDagactiviteit";
import BelastingUitleg from "./shared/BelastingUitleg";
import CijferTegels from "./shared/CijferTegels";
import CoachOordeel from "./shared/CoachOordeel";
import useVeeg from "../lib/useVeeg";
import SportDetail from "./SportDetail";
import SportRing from "./shared/SportRing";
import WeekKop from "./shared/WeekKop";
import { pauzeTekst } from "./shared/PauzePaneel";
import { komma, metTeken } from "../lib/uiHelpers";
import { belastingPerWeek, duur, krachtNaam, perSport } from "../lib/dashboard";
import { formatDateNL, toDateStr, todayStr } from "../lib/calculations";
import Uitleg from "./shared/Uitleg";

const dagNaam = (d) => new Date(d + "T12:00:00").toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });
const dagKort = (d) => new Date(d + "T12:00:00").toLocaleDateString("nl-NL", { weekday: "short" });
const verschuif = (datum, n) => {
  const d = new Date(datum + "T12:00:00");
  d.setDate(d.getDate() + n);
  return toDateStr(d);
};

/**
 * Terugkijken op één week: wat je deed, hoe dat zich verhoudt tot een gewone
 * week en wat het opleverde. Wat er komt staat bij Planning, dus niet hier.
 */
export default function WeekTab({ cardioLogs = [], workoutLogs = [], profiel, onOpenSession, onOpenKracht, onPlanning, onWandeling }) {
  const [datum, setDatum] = useState(todayStr());
  const [week, setWeek] = useState(null);
  const [fout, setFout] = useState("");
  const [toonBelasting, setToonBelasting] = useState(false);
  const [sportPopup, setSportPopup] = useState(null);
  const [toonActief, setToonActief] = useState(false);
  const { dagen: dagActief, actiefIn, versie } = useDagactiviteit(cardioLogs, workoutLogs);

  useEffect(() => {
    let weg = false;
    setFout("");
    api.getWeek(datum).then((w) => { if (!weg) setWeek(w); }, (err) => { if (!weg) setFout(err.message); });
    return () => { weg = true; };
  }, [datum, versie]);

  // Naar rechts vegen haalt de vorige week erbij, zoals je in een agenda bladert.
  const [richting, setRichting] = useState("");
  const magVerder = week && week.tot < todayStr();
  const blader = (weken) => {
    setRichting(weken < 0 ? " tc-week-terug" : " tc-week-verder");
    setDatum(verschuif(week.van, 7 * weken));
  };
  const veeg = useVeeg({ naarRechts: () => blader(-1), naarLinks: () => { if (magVerder) blader(1); } });

  if (fout) return <div className="tc-error"><span>De week is niet op te halen: {fout}</span></div>;
  if (!week) return <p className="tc-import-help"><Loader2 size={14} className="spin" /> Laden…</p>;

  const { aantallen: n, punten, fitheid, slaap, minuten } = week;
  const actief = actiefIn(week.van, week.tot);
  const uitPlan = n.gedaan + n.overgeslagen + n.open;
  const sporten = perSport(cardioLogs, workoutLogs, week.tot, 7);
  // Een week die nog loopt is nooit zo vol als een hele; dan geen verschil.
  const tegenNormaal = (nu, normaal, toon, verschil) =>
    normaal && (week.lopend ? `normaal ${toon(normaal)} per week` : `${verschil(nu - normaal)}, normaal ${toon(normaal)}`);
  const zelf = (v) => v;
  const opbrengst = [
    ...week.krachtRecords.slice(0, 5).map((r) => `${r.naam}: geschat maximum ${komma(r.nu)} kg, het beste in acht weken (was ${komma(r.eerder)}).`),
    ...week.voeldeZwaarder.map((g) => `${g.type} op ${dagNaam(g.datum)} voelde zwaarder dan normaal: RPE ${komma(g.rpe)} tegen ${komma(g.normaal)}.`),
    fitheid?.begin != null && fitheidZin(fitheid.eind - fitheid.begin),
    punten?.normaal && weekZin(punten.week / punten.normaal, week.lopend),
  ].filter(Boolean);
  return (
    <div className="tc-week" {...veeg}>
      <div key={week.van} className={"tc-week-blad" + richting}>
      <WeekKop van={week.van} tot={week.tot} lopend={week.lopend} magVerder={magVerder} blader={blader} />

      {week.pauzes.map((p) => <p className="tc-import-help" key={p.id}><Palmtree size={14} /> {pauzeTekst(p)}</p>)}
      {week.blok?.focus && <p className="tc-import-help"><strong>Bedoeling van de week:</strong> {week.blok.focus}</p>}

      <CijferTegels tegels={[
        {
          kleur: "teal", titel: "Trainingen", waarde: n.gedaan + n.extra,
          tekst: [uitPlan ? `${n.gedaan} van ${uitPlan} uit je planning` : "niets gepland", n.extra && uitPlan ? `${n.extra} extra` : null].filter(Boolean).join(", "),
        },
        {
          kleur: "oranje", titel: "Tijd", waarde: duur(minuten.cardio + minuten.kracht),
          tekst: tegenNormaal(minuten.cardio + minuten.kracht, minuten.normaal, duur, duurVerschil) || `cardio ${duur(minuten.cardio)}, kracht ${duur(minuten.kracht)}`,
        },
        punten && { kleur: "paars", titel: "Belasting", waarde: punten.week, tekst: tegenNormaal(punten.week, punten.normaal, zelf, metTeken) || "punten, alles samen", onClick: () => setToonBelasting(true) },
        fitheid && {
          kleur: "rood", titel: "Fitheid", waarde: komma(fitheid.eind),
          tekst: fitheid.begin === null ? "eerste week" : `${verschilTekst(fitheid.eind - fitheid.begin)} deze week`,
        },
        actief && { kleur: "navy", titel: "Actief overdag", waarde: duur(actief.minuten), tekst: actief.vraag ? "klopt dit? tik om te kiezen" : `${actief.punten} punten van je belasting`, onClick: () => setToonActief(true) },
        slaap.gemiddeld && { kleur: "blauw", titel: "Slaap per nacht", waarde: duur(slaap.gemiddeld), tekst: slaap.normaal ? `${duurVerschil(slaap.gemiddeld - slaap.normaal)}, normaal ${duur(slaap.normaal)}` : null },
      ]} />
      {punten && (
        <BelastingUitleg>
          <p>Hier staan al je trainingen van de week samen, met wat je verder overdag deed. Normaal is je gemiddelde per week over de vier weken ervoor.</p>
        </BelastingUitleg>
      )}

      <div className="tc-helften tc-helften-gelijk">
        <section className="tc-tile tc-tile-navy" aria-label="Wat je deed">
          <div className="tc-tile-head">
            <h3 className="tc-tile-title">Wat je deed</h3>
            {week.lopend && onPlanning && (
              <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={onPlanning}><CalendarDays size={14} /> Naar je planning</button>
            )}
          </div>
          <SportRing sporten={sporten} onOpen={(sport) => setSportPopup({ begin: sport })} />
          {[["overgeslagen", "Niet gedaan"], ["gepland", "Staat nog open"]].map(([status, kop]) => {
            const lijst = week.sessies.filter((s) => s.status === status);
            return lijst.length > 0 && (
              <p className="tc-tile-tekst" key={status}>{kop}: {lijst.map((s) => `${s.discipline === "kracht" ? krachtNaam(s.type) : s.type} (${dagKort(s.datum)})`).join(", ")}</p>
            );
          })}
        </section>
        <section className="tc-card">
          <h3 className="tc-tile-title">Wat het opleverde</h3>
          {opbrengst.length > 0
            ? <ul className="tc-weeklijst">{opbrengst.map((zin) => <li key={zin}>{zin}</li>)}</ul>
            : <p className="tc-import-help">Nog te weinig gegevens om iets te vergelijken.</p>}
        </section>
      </div>
      <Uitleg begrippen={["fitheid", actief && "actiefOverdag", "maximum", "normaal", "extra", "rpe"].filter(Boolean)} />
      <CoachOordeel key={week.van} bewaard={week.oordeel} vraag={(force) => api.getWeekOordeel(week.van, force)}
        uitleg={week.lopend
          ? "De week loopt nog. De coach kijkt naar wat er al is, en zegt wat er volgende week anders moet."
          : "De coach kijkt terug op deze week en zegt wat er in de week erna anders moet."} />
      </div>

      {sportPopup && (
        <SportDetail {...sportPopup} periode={week.lopend ? "Deze week" : `${formatDateNL(week.van)} tot en met ${formatDateNL(week.tot)}`}
          {...{ sporten, cardioLogs, workoutLogs, onOpenSession, onOpenKracht }} vandaag={week.tot} dagen={7} onClose={() => setSportPopup(null)} />
      )}
      {toonActief && actief && <ActiefDetail actief={actief} van={week.van} tot={week.tot} lopend={week.lopend} onWandeling={onWandeling} onClose={() => setToonActief(false)} />}
      {toonBelasting && (
        <BelastingDetail week={belastingPerWeek({ cardioLogs, workoutLogs, profiel, dagActief, vandaag: week.van, aantal: 1 })[0]} lopend={week.lopend}
          actief={actief} onActief={() => { setToonBelasting(false); setToonActief(true); }}
          onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} onClose={() => setToonBelasting(false)} />
      )}
    </div>
  );
}

const duurVerschil = (min) => (Math.abs(min) < 1 ? "gelijk" : `${min > 0 ? "+" : "−"}${duur(Math.abs(min))}`);

/** Hoe zwaar deze week was naast een gewone week. */
function weekZin(deel, lopend) {
  if (lopend) return deel > 1.2 ? "Je zit deze week nu al boven je gewone belasting." : null;
  if (deel > 1.2) return "Deze week was zwaarder dan je gewend was.";
  return deel < 0.7 ? "Deze week was rustiger dan je gewend was." : "Deze week was ongeveer zo zwaar als je gewend was.";
}

const verschilTekst = (v) => (Math.abs(v) < 0.05 ? "gelijk" : `${v > 0 ? "+" : "−"}${komma(Math.abs(v).toFixed(1))}`);
function fitheidZin(v) {
  if (Math.abs(v) < 0.3) return "Je fitheid bleef gelijk.";
  return v > 0 ? `Je fitheid ging ${komma(v.toFixed(1))} omhoog.` : `Je fitheid zakte ${komma(Math.abs(v).toFixed(1))}. Dat hoort bij een rustige week.`;
}
