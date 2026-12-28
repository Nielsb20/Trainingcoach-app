import { useState } from "react";
import { Pencil } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Cell, Tooltip, ResponsiveContainer } from "recharts";
import BelastingUitleg from "./shared/BelastingUitleg";
import CijferTegels from "./shared/CijferTegels";
import ConfirmDeleteButton from "./shared/ConfirmDeleteButton";
import OefeningDetail from "./OefeningDetail";
import { computeWeeklyStrengthLoad, todayStr } from "../lib/calculations";
import { duur, getal, getild, krachtNaam, krachtRegel, oefeningVoortgang, srpePunten, wanneer } from "../lib/dashboard";
import { AS, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";
import { datumKort, komma, verschilTekst } from "../lib/uiHelpers";
import useWeken from "../lib/useWeken";
import Uitleg from "./shared/Uitleg";
import WeekKop from "./shared/WeekKop";

const WEKEN = 12;

/**
 * Voortgang, Kracht: hoe je week eruitziet, hoe elke oefening ervoor staat, hoe
 * zwaar je weken waren en wat je laatst deed. Een oefening opent zijn verloop,
 * een training zijn analyse.
 */
export default function KrachtOverzicht({ workoutLogs, onOpenKracht, onBewerk, onVerwijder }) {
  const [oefening, setOefening] = useState(null);
  const [alles, setAlles] = useState(false);
  const vandaag = todayStr();
  const trainingen = [...workoutLogs].sort((a, b) => (a.date > b.date ? -1 : 1));
  const laatste = trainingen[0];
  // Op maandagochtend is deze week leeg; begin bij de week van je laatste training.
  const blad = useWeken({ datums: workoutLogs.map((l) => l.date), begin: laatste.date, uit: alles });
  const week = workoutLogs.filter((l) => blad.bevat(l.date) && l.date <= vandaag);
  const minuten = week.reduce((s, l) => s + (l.durationMin || 0), 0);
  const kilos = week.reduce((s, l) => s + getild(l), 0);
  // In dezelfde punten als Week en Belasting; zie computeWeeklyStrengthLoad voor weken zonder RPE.
  const alleWeken = (computeWeeklyStrengthLoad(workoutLogs, Infinity) || []).map((w) => ({ ...w, punten: srpePunten(w.sRpe), kort: datumKort(w.weekStart) }));
  const nr = alleWeken.findIndex((w) => w.weekStart === blad.van);
  // De grafiek schuift pas mee als je verder terug bent dan hij laat zien.
  const vanaf = Math.max(0, Math.min(nr < 0 ? Infinity : nr, alleWeken.length - WEKEN));
  const weken = alleWeken.slice(vanaf, vanaf + WEKEN);
  const ervoor = alleWeken.slice(Math.max(0, nr - 4), Math.max(0, nr));
  const normaal = ervoor.length ? Math.round(ervoor.reduce((s, w) => s + (w.punten || 0), 0) / ervoor.length) : null;
  const oefeningen = oefeningVoortgang(workoutLogs);

  return (
    <div className="tc-veegbaar" {...blad.veeg}>
      <WeekKop {...blad} />
      <div key={blad.van} className={"tc-week-blad" + blad.richting}>
      <CijferTegels tegels={[
        { kleur: "oranje", titel: "Trainingen", waarde: week.length,
          tekst: minuten ? `${duur(minuten)} getraind` : week.length ? "zonder duur gelogd" : blad.lopend ? "nog niets gelogd" : "niets gelogd" },
        { kleur: "paars", titel: "Getild", waarde: getal(kilos), eenheid: "kg", tekst: "gewicht × herhalingen" },
        { kleur: "blauw", titel: "Belasting", waarde: alleWeken[nr]?.punten ?? "–",
          tekst: normaal === null ? "punten" : `punten, normaal ${normaal} per week` },
        { kleur: "teal", titel: "Laatste training", waarde: datumKort(laatste.date), tekst: `${krachtNaam(laatste.dayName)}, ${wanneer(laatste.date, vandaag)}` },
      ]} />
      </div>
      <div className="tc-helften">
        <section aria-label="Je oefeningen">
          <h2 className="tc-section-title">Je oefeningen</h2>
          <div className="tc-tabel-tegel">
            <table className="tc-table tc-table-smal">
              <thead><tr><th>Oefening</th><th>Beste set</th><th>Verschil</th></tr></thead>
              <tbody>
                {oefeningen.map((o) => (
                  <tr key={o.naam} className="tc-rij-klik" onClick={() => setOefening(o.naam)}>
                    <td>
                      <button className="tc-link-btn">{o.naam}</button>
                      <small>{wanneer(o.datum, vandaag)}</small>
                    </td>
                    <td className="tc-mono">{o.kg ? `${komma(o.kg)} kg × ${o.herh}` : `${o.herh} herh.`}</td>
                    <td className="tc-mono">{verschilTekst(o)}{o.sinds && <small>sinds {datumKort(o.sinds)}</small>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Uitleg begrippen={["besteSet", "verschil", "volume", "rpe"]} />
        </section>
        <section>
          <h2 className="tc-section-title">Belasting per week</h2>
          <div className="tc-chart-wrap tc-chart-klik">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={weken} margin={{ top: 5, right: 20, left: 0, bottom: 0 }}
                onClick={(e) => { const w = weken[Number(e?.activeTooltipIndex ?? NaN)]; if (w) blad.kies(w.weekStart); }}>
                <CartesianGrid stroke={RASTER} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="kort" stroke={AS} fontSize={11} minTickGap={16} />
                <YAxis stroke={AS} fontSize={12} />
                <Tooltip contentStyle={TOOLTIP} labelFormatter={(l) => `Week van ${l}`}
                  formatter={(v, _, x) => [`${v} (${x.payload.sessionsRated} van ${x.payload.sessions} met duur en RPE)`, "Belasting"]} />
                <Bar dataKey="punten" fill={KLEUR.oranje} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {weken.map((w) => <Cell key={w.weekStart} fillOpacity={w.weekStart === blad.van ? 1 : 0.5} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <BelastingUitleg>
            <p>
              Hier zie je alleen kracht; bij Week staat alles samen. Normaal is je gemiddelde van de vier weken ervoor, ook de
              weken zonder training. Trainingen zonder duur of RPE tellen hier niet mee.
            </p>
          </BelastingUitleg>
          <h2 className="tc-section-title">{alles ? "Alle trainingen" : blad.lopend ? "Trainingen van deze week" : `Trainingen, week van ${datumKort(blad.van)}`}</h2>
          {!alles && !week.length && <p className="tc-import-help">{blad.lopend ? "Nog geen krachttraining deze week." : "Geen krachttraining in deze week."}</p>}
          <div key={alles ? "alles" : blad.van} className={"tc-trainingen tc-week-blad" + blad.richting}>
            {(alles ? trainingen : trainingen.filter((l) => week.includes(l))).map((l) => (
              <div className="tc-training" key={l.id}>
                <button className="tc-training-open" title="Bekijk de analyse" onClick={() => onOpenKracht?.(l.id)}>
                  <strong>{datumKort(l.date)}</strong>
                  <span>
                    {krachtNaam(l.dayName)}
                    <small>{krachtRegel(l)}</small>
                  </span>
                </button>
                <button className="tc-icon-btn" title="Deze training bewerken" onClick={() => onBewerk(l.id)}><Pencil size={14} /></button>
                <ConfirmDeleteButton onConfirm={() => onVerwijder(l.id)} title="Deze training verwijderen" />
              </div>
            ))}
          </div>
          {(alles || trainingen.length > week.length) && (
            <button className="tc-link-btn" onClick={() => setAlles(!alles)}>{alles ? "Toon per week" : `Toon alle ${trainingen.length} trainingen`}</button>
          )}
        </section>
      </div>
      {oefening && <OefeningDetail naam={oefening} workoutLogs={workoutLogs} onOpenKracht={onOpenKracht} onClose={() => setOefening(null)} />}
    </div>
  );
}
