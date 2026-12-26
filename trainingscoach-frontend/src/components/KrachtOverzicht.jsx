import { useState } from "react";
import { Pencil } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import BelastingUitleg from "./shared/BelastingUitleg";
import CijferTegels from "./shared/CijferTegels";
import ConfirmDeleteButton from "./shared/ConfirmDeleteButton";
import OefeningDetail from "./OefeningDetail";
import { computeWeeklyStrengthLoad, todayStr } from "../lib/calculations";
import { duur, getal, getild, krachtNaam, krachtRegel, maandagVan, oefeningVoortgang, srpePunten, wanneer } from "../lib/dashboard";
import { AS, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";
import { datumKort, komma, verschilTekst } from "../lib/uiHelpers";
import Uitleg from "./shared/Uitleg";

const AANTAL = 5;

/**
 * Voortgang, Kracht: hoe je week eruitziet, hoe elke oefening ervoor staat, hoe
 * zwaar je weken waren en wat je laatst deed. Een oefening opent zijn verloop,
 * een training zijn analyse.
 */
export default function KrachtOverzicht({ workoutLogs, onOpenKracht, onBewerk, onVerwijder }) {
  const [oefening, setOefening] = useState(null);
  const [alles, setAlles] = useState(false);
  const vandaag = todayStr();
  const maandag = maandagVan(vandaag);
  const week = workoutLogs.filter((l) => l.date >= maandag && l.date <= vandaag);
  const minuten = week.reduce((s, l) => s + (l.durationMin || 0), 0);
  const kilos = week.reduce((s, l) => s + getild(l), 0);
  const trainingen = [...workoutLogs].sort((a, b) => (a.date > b.date ? -1 : 1));
  const laatste = trainingen[0];
  // In dezelfde punten als Week en Belasting; zie computeWeeklyStrengthLoad voor weken zonder RPE.
  const weken = (computeWeeklyStrengthLoad(workoutLogs, 12) || []).map((w) => ({ ...w, punten: srpePunten(w.sRpe), kort: datumKort(w.weekStart) }));
  const ervoor = weken.slice(-5, -1);
  const normaal = ervoor.length ? Math.round(ervoor.reduce((s, w) => s + (w.punten || 0), 0) / ervoor.length) : null;
  const oefeningen = oefeningVoortgang(workoutLogs);

  return (
    <>
      <CijferTegels tegels={[
        { kleur: "oranje", titel: "Deze week", waarde: week.length, eenheid: week.length === 1 ? "training" : "trainingen",
          tekst: minuten ? `${duur(minuten)} getraind` : week.length ? "zonder duur gelogd" : "nog niets gelogd" },
        { kleur: "paars", titel: "Getild", waarde: getal(kilos), eenheid: "kg", tekst: "deze week, gewicht × herhalingen" },
        { kleur: "blauw", titel: "Belasting", waarde: weken.at(-1)?.punten ?? "–",
          tekst: normaal === null ? "punten deze week" : `punten deze week, normaal ${normaal}` },
        { kleur: "teal", titel: "Laatste training", waarde: datumKort(laatste.date), tekst: `${krachtNaam(laatste.dayName)}, ${wanneer(laatste.date, vandaag)}` },
      ]} />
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
          <div className="tc-chart-wrap">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={weken} margin={{ top: 5, right: 20, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={RASTER} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="kort" stroke={AS} fontSize={11} minTickGap={16} />
                <YAxis stroke={AS} fontSize={12} />
                <Tooltip contentStyle={TOOLTIP} labelFormatter={(l) => `Week van ${l}`}
                  formatter={(v, _, x) => [`${v} (${x.payload.sessionsRated} van ${x.payload.sessions} met duur en RPE)`, "Belasting"]} />
                <Bar dataKey="punten" fill={KLEUR.oranje} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <BelastingUitleg>
            <p>
              Hier zie je alleen kracht; bij Week staat alles samen. Normaal is je gemiddelde van de vier weken ervoor, ook de
              weken zonder training. Trainingen zonder duur of RPE tellen hier niet mee.
            </p>
          </BelastingUitleg>
          <h2 className="tc-section-title">Laatste trainingen</h2>
          <div className="tc-trainingen">
            {(alles ? trainingen : trainingen.slice(0, AANTAL)).map((l) => (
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
          {trainingen.length > AANTAL && (
            <button className="tc-link-btn" onClick={() => setAlles(!alles)}>{alles ? "Toon minder" : `Toon alle ${trainingen.length} trainingen`}</button>
          )}
        </section>
      </div>
      {oefening && <OefeningDetail naam={oefening} workoutLogs={workoutLogs} onOpenKracht={onOpenKracht} onClose={() => setOefening(null)} />}
    </>
  );
}
