import { useEffect, useState } from "react";
import { Activity, CalendarDays, Check, ChevronLeft, ChevronRight, Clock, Dumbbell, Loader2, Palmtree, Plus, X } from "lucide-react";
import * as api from "../api/client";
import BelastingDetail from "./BelastingDetail";
import BelastingUitleg from "./shared/BelastingUitleg";
import CijferTegels from "./shared/CijferTegels";
import CoachOordeel from "./shared/CoachOordeel";
import { pauzeTekst } from "./shared/PauzePaneel";
import { komma, metTeken } from "../lib/uiHelpers";
import { belastingPerWeek, duur, krachtNaam } from "../lib/dashboard";
import { formatDateNL, toDateStr, todayStr } from "../lib/calculations";
import Uitleg from "./shared/Uitleg";

const STATUS = {
  gedaan: ["gedaan", Check], overgeslagen: ["niet gedaan", X], gepland: ["staat nog open", Clock],
  extra: ["extra", Plus], pauze: ["pauze", Palmtree],
};
const dagNaam = (d) => new Date(d + "T12:00:00").toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });
const verschuif = (datum, n) => {
  const d = new Date(datum + "T12:00:00");
  d.setDate(d.getDate() + n);
  return toDateStr(d);
};

/**
 * Terugkijken op één week: wat je deed, hoe dat zich verhoudt tot een gewone
 * week en wat het opleverde. Wat er komt staat bij Planning, dus niet hier.
 */
export default function WeekTab({ cardioLogs = [], workoutLogs = [], profiel, onOpenSession, onOpenKracht, onPlanning }) {
  const [datum, setDatum] = useState(todayStr());
  const [week, setWeek] = useState(null);
  const [fout, setFout] = useState("");
  const [toonBelasting, setToonBelasting] = useState(false);

  useEffect(() => {
    let weg = false;
    setFout("");
    api.getWeek(datum).then((w) => { if (!weg) setWeek(w); }, (err) => { if (!weg) setFout(err.message); });
    return () => { weg = true; };
  }, [datum]);

  if (fout) return <div className="tc-error"><span>De week is niet op te halen: {fout}</span></div>;
  if (!week) return <p className="tc-import-help"><Loader2 size={14} className="spin" /> Laden…</p>;

  const { aantallen: n, punten, fitheid, slaap, minuten } = week;
  const uitPlan = n.gedaan + n.overgeslagen + n.open;
  const dagen = [...new Set(week.sessies.map((s) => s.datum))];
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
    <div className="tc-week">
      <div className="tc-planner-nav">
        <button className="tc-btn tc-btn-ghost tc-btn-sm" aria-label="Vorige week" onClick={() => setDatum(verschuif(week.van, -7))}><ChevronLeft size={14} /></button>
        <span className="tc-planner-range">{week.lopend ? "Deze week, " : ""}{formatDateNL(week.van)} tot en met {formatDateNL(week.tot)}</span>
        <button className="tc-btn tc-btn-ghost tc-btn-sm" aria-label="Volgende week" disabled={week.tot >= todayStr()}
          onClick={() => setDatum(verschuif(week.van, 7))}><ChevronRight size={14} /></button>
      </div>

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
        punten && { kleur: "paars", titel: "Belasting", waarde: punten.week, tekst: tegenNormaal(punten.week, punten.normaal, zelf, metTeken) || "punten, alle sporten samen", onClick: () => setToonBelasting(true) },
        fitheid && {
          kleur: "rood", titel: "Fitheid", waarde: komma(fitheid.eind),
          tekst: fitheid.begin === null ? "eerste week" : `${verschilTekst(fitheid.eind - fitheid.begin)} deze week`,
        },
        slaap.gemiddeld && { kleur: "blauw", titel: "Slaap per nacht", waarde: duur(slaap.gemiddeld), tekst: slaap.normaal ? `${duurVerschil(slaap.gemiddeld - slaap.normaal)}, normaal ${duur(slaap.normaal)}` : null },
      ]} />
      {punten && (
        <BelastingUitleg>
          <p>Hier staan al je trainingen van de week samen. Normaal is je gemiddelde per week over de vier weken ervoor.</p>
        </BelastingUitleg>
      )}

      <div className="tc-duo">
        <section>
          <div className="tc-blokkop">
            <h2>Wat je deed</h2>
            {week.lopend && onPlanning && (
              <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={onPlanning}><CalendarDays size={14} /> Naar je planning</button>
            )}
          </div>
          {dagen.length === 0 && <p className="tc-import-help">Geen trainingen in deze week.</p>}
          <div className="tc-week-dagen">
            {dagen.map((d) => (
              <div className={"tc-planner-day" + (d === todayStr() ? " tc-planner-today" : "")} key={d}>
                <div className="tc-planner-daylabel">
                  <span className="tc-planner-weekday">{new Date(d + "T12:00:00").toLocaleDateString("nl-NL", { weekday: "short" })}</span>
                  <span className="tc-planner-date">{formatDateNL(d).replace(/ \d{4}$/, "")}</span>
                </div>
                <div className="tc-planner-sessions">
                  {week.sessies.filter((s) => s.datum === d).map((s, i) => (
                    <Sessie key={i} s={s} onOpen={s.discipline === "kracht" ? onOpenKracht : onOpenSession} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <div>
          <div className="tc-blokkop"><h2>Wat het opleverde</h2></div>
          <section className="tc-card">
            {opbrengst.length > 0
              ? <ul className="tc-weeklijst">{opbrengst.map((zin) => <li key={zin}>{zin}</li>)}</ul>
              : <p className="tc-import-help">Nog te weinig gegevens om iets te vergelijken.</p>}
          </section>
          <Uitleg begrippen={["fitheid", "maximum", "normaal", "extra", "rpe"]} />
          <CoachOordeel key={week.van} bewaard={week.oordeel} vraag={(force) => api.getWeekOordeel(week.van, force)}
            uitleg={week.lopend
              ? "De week loopt nog. De coach kijkt naar wat er al is, en zegt wat er volgende week anders moet."
              : "De coach kijkt terug op deze week en zegt wat er in de week erna anders moet."} />
        </div>
      </div>
      {toonBelasting && (
        <BelastingDetail week={belastingPerWeek({ cardioLogs, workoutLogs, profiel, vandaag: week.van, aantal: 1 })[0]} lopend={week.lopend}
          onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} onClose={() => setToonBelasting(false)} />
      )}
    </div>
  );
}

/** Dezelfde kaart als in de planning: één titel, één regel, klikken opent de analyse. */
function Sessie({ s, onOpen }) {
  const [naam, Icoon] = STATUS[s.status];
  const kracht = s.discipline === "kracht";
  const Sport = kracht ? Dumbbell : Activity;
  const g = s.gedaan;
  const cijfers = g && [g.duurMin && `${g.duurMin} min`, g.vermogen && `${g.vermogen} W`, g.hartslag && `${g.hartslag} bpm`, g.rpe && `RPE ${komma(g.rpe)}`].filter(Boolean).join(" · ");
  return (
    <div className={`tc-planner-session tc-disc-${kracht ? "kracht" : "cardio"} tc-status-${s.status}`}>
      <Icoon size={16} aria-hidden="true" style={{ flexShrink: 0, color: g ? "var(--cardio)" : "var(--text-muted)" }} />
      <div className="tc-gpxbatch-info">
        <span className="tc-planner-type">
          <Sport size={12} style={{ marginRight: 5, color: kracht ? "var(--strength)" : "var(--cardio)" }} />
          {kracht ? krachtNaam(s.type) : s.type}
          {s.status === "extra" && <span className="tc-planner-moment">extra</span>}
        </span>
        <span className="tc-event-notes">{cijfers || naam}</span>
        {g && s.id && <button className="tc-btn tc-planner-analyse" onClick={() => onOpen?.(s.id)}>Bekijk analyse</button>}
      </div>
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
