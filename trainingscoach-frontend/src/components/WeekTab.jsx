import { useEffect, useState } from "react";
import { Bike, Check, ChevronLeft, ChevronRight, Clock, Dumbbell, Loader2, Palmtree, Plus, X } from "lucide-react";
import * as api from "../api/client";
import CijferTegels from "./shared/CijferTegels";
import CoachOordeel from "./shared/CoachOordeel";
import { pauzeTekst } from "./shared/PauzePaneel";
import { komma } from "../lib/uiHelpers";
import { duur } from "../lib/dashboard";
import { formatDateNL, toDateStr, todayStr } from "../lib/calculations";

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

/** Eén week op een rij: het plan, wat je deed, wat het opleverde en wat er komt. */
export default function WeekTab() {
  const [datum, setDatum] = useState(todayStr());
  const [week, setWeek] = useState(null);
  const [fout, setFout] = useState("");

  useEffect(() => {
    let weg = false;
    setFout("");
    api.getWeek(datum).then((w) => { if (!weg) setWeek(w); }, (err) => { if (!weg) setFout(err.message); });
    return () => { weg = true; };
  }, [datum]);

  if (fout) return <div className="tc-error"><span>De week is niet op te halen: {fout}</span></div>;
  if (!week) return <p className="tc-import-help"><Loader2 size={14} className="spin" /> Laden…</p>;

  const { aantallen: n, punten, fitheid, slaap, minuten, volgendeWeek } = week;
  const uitPlan = n.gedaan + n.overgeslagen + n.open;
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
          tekst: `cardio ${duur(minuten.cardio)}, kracht ${duur(minuten.kracht)}`,
        },
        punten && { kleur: "paars", titel: "Belasting", waarde: punten.week, tekst: `punten, de week ervoor ${punten.vorigeWeek}` },
        fitheid && {
          kleur: "rood", titel: "Fitheid", waarde: komma(fitheid.eind),
          tekst: fitheid.begin === null ? "eerste week" : `${verschilTekst(fitheid.eind - fitheid.begin)} deze week`,
        },
        slaap.gemiddeld && { kleur: "blauw", titel: "Slaap per nacht", waarde: duur(slaap.gemiddeld), tekst: slaap.normaal ? `normaal ${duur(slaap.normaal)}` : null },
      ]} />

      <div className="tc-duo">
        <section className="tc-card">
          <h2 className="tc-day-name">Gepland en gedaan</h2>
          {week.sessies.length === 0 && <p className="tc-import-help">Geen trainingen in deze week.</p>}
          <ul className="tc-weeklijst">
            {week.sessies.map((s, i) => {
              const [naam, Icoon] = STATUS[s.status];
              const g = s.gedaan;
              return (
                <li key={i} className={`tc-week-${s.status}`}>
                  <Icoon size={15} aria-hidden="true" />
                  <span>
                    <strong>{s.type}</strong> <span className="tc-today-meta">{dagNaam(s.datum)} · {naam}</span>
                    {g && <small>{[g.duurMin && `${g.duurMin} min`, g.vermogen && `${g.vermogen} W`, g.hartslag && `${g.hartslag} bpm`, g.rpe && `RPE ${komma(g.rpe)}`].filter(Boolean).join(" · ")}</small>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <div>
          <section className="tc-card">
            <h2 className="tc-day-name">Wat het opleverde</h2>
            <ul className="tc-weeklijst">
              {week.krachtRecords.slice(0, 5).map((r) => (
                <li key={r.naam}>{r.naam}: geschat maximum {komma(r.nu)} kg, het beste in acht weken (was {komma(r.eerder)}).</li>
              ))}
              {week.voeldeZwaarder.map((g) => (
                <li key={g.datum + g.type}>{g.type} op {dagNaam(g.datum)} voelde zwaarder dan normaal: RPE {komma(g.rpe)} tegen {komma(g.normaal)}.</li>
              ))}
              {fitheid?.begin != null && <li>{fitheidZin(fitheid.eind - fitheid.begin)}</li>}
            </ul>
            {!week.krachtRecords.length && !week.voeldeZwaarder.length && fitheid?.begin == null && <p className="tc-import-help">Nog te weinig gegevens om iets te vergelijken.</p>}
          </section>
          <section className="tc-card">
            <h2 className="tc-day-name">De week erna</h2>
            {volgendeWeek.blok?.focus && <p className="tc-import-help">{volgendeWeek.blok.focus}</p>}
            {volgendeWeek.sessies.length === 0 && <p className="tc-import-help">Er staat niets open in de planning.</p>}
            <ul className="tc-weeklijst">
              {volgendeWeek.sessies.map((s, i) => (
                <li key={i}>
                  {s.discipline === "kracht" ? <Dumbbell size={15} aria-hidden="true" /> : <Bike size={15} aria-hidden="true" />}
                  <span><strong>{s.type}</strong> <span className="tc-today-meta">{dagNaam(s.datum)}</span>{s.invulling && <small>{s.invulling}</small>}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <CoachOordeel key={week.van} bewaard={week.oordeel} vraag={(force) => api.getWeekOordeel(week.van, force)}
        uitleg={week.lopend
          ? "De week loopt nog. De coach kijkt naar wat er al is, en zegt wat er volgende week anders moet."
          : "De coach kijkt terug op deze week en zegt wat er in de week erna anders moet."} />
    </div>
  );
}

const verschilTekst = (v) => (Math.abs(v) < 0.05 ? "gelijk" : `${v > 0 ? "+" : "−"}${komma(Math.abs(v).toFixed(1))}`);
function fitheidZin(v) {
  if (Math.abs(v) < 0.3) return "Je fitheid bleef gelijk.";
  return v > 0 ? `Je fitheid ging ${komma(v.toFixed(1))} omhoog.` : `Je fitheid zakte ${komma(Math.abs(v).toFixed(1))}. Dat hoort bij een rustige week.`;
}
