import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import CijferTegels from "./shared/CijferTegels";
import { computeWeeklyStrengthLoad, todayStr } from "../lib/calculations";
import { duur, getal, getild, krachtNaam, maandagVan, oefeningVoortgang, wanneer } from "../lib/dashboard";
import { AS, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";
import { komma } from "../lib/uiHelpers";

const kort = (d) => new Date(d + "T00:00:00").toLocaleDateString("nl-NL", { day: "numeric", month: "short" });

const verschilTekst = (o) =>
  o.verschil === null ? "eerste keer"
    : o.verschil === 0 ? "gelijk"
      : `${o.verschil > 0 ? "+" : "−"}${komma(Math.abs(o.verschil))} ${o.eenheid}`;

/**
 * Bovenkant van Voortgang, Kracht: hoe je week eruitziet, hoe zwaar je weken
 * waren en hoe elke oefening ervoor staat. Een oefening kiezen opent het
 * verloop eronder.
 */
export default function KrachtOverzicht({ workoutLogs, gekozen, onKies }) {
  const vandaag = todayStr();
  const maandag = maandagVan(vandaag);
  const week = workoutLogs.filter((l) => l.date >= maandag && l.date <= vandaag);
  const minuten = week.reduce((s, l) => s + (l.durationMin || 0), 0);
  const kilos = week.reduce((s, l) => s + getild(l), 0);
  const laatste = workoutLogs.reduce((a, b) => (!a || b.date > a.date ? b : a), null);
  // Belasting is minuten × RPE; zie computeWeeklyStrengthLoad voor weken zonder RPE.
  const weken = (computeWeeklyStrengthLoad(workoutLogs, 12) || []).map((w) => ({ ...w, kort: kort(w.weekStart) }));
  const ervoor = weken.slice(-5, -1);
  const normaal = ervoor.length ? Math.round(ervoor.reduce((s, w) => s + (w.sRpe || 0), 0) / ervoor.length) : null;
  const oefeningen = oefeningVoortgang(workoutLogs);

  return (
    <>
      <CijferTegels tegels={[
        { kleur: "oranje", titel: "Deze week", waarde: week.length, eenheid: week.length === 1 ? "training" : "trainingen",
          tekst: minuten ? `${duur(minuten)} getraind` : week.length ? "zonder duur gelogd" : "nog niets gelogd" },
        { kleur: "paars", titel: "Getild", waarde: getal(kilos), eenheid: "kg", tekst: "deze week, gewicht × herhalingen" },
        { kleur: "blauw", titel: "Belasting", waarde: weken.at(-1)?.sRpe ?? "–",
          tekst: normaal === null ? "deze week, minuten × RPE" : `deze week, normaal ${normaal}` },
        { kleur: "teal", titel: "Laatste training", waarde: kort(laatste.date), tekst: `${krachtNaam(laatste.dayName)}, ${wanneer(laatste.date, vandaag)}` },
      ]} />
      <div className="tc-helften">
        <section aria-label="Je oefeningen">
          <h2 className="tc-section-title">Je oefeningen</h2>
          <div className="tc-tabel-tegel">
            <table className="tc-table tc-table-smal">
              <thead><tr><th>Oefening</th><th>Beste set</th><th>Verschil</th></tr></thead>
              <tbody>
                {oefeningen.map((o) => (
                  <tr key={o.naam} className="tc-rij-klik" onClick={() => onKies(o.naam)}>
                    <td>
                      <button className="tc-link-btn" aria-pressed={o.naam === gekozen}>{o.naam}</button>
                      <small>{wanneer(o.datum, vandaag)}</small>
                    </td>
                    <td className="tc-mono">{o.kg ? `${komma(o.kg)} kg × ${o.herh}` : `${o.herh} herh.`}</td>
                    <td className="tc-mono">{verschilTekst(o)}{o.sinds && <small>sinds {kort(o.sinds)}</small>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
                <Bar dataKey="sRpe" fill={KLEUR.oranje} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="tc-import-help">
            Belasting is minuten × RPE. Normaal is je gemiddelde van de vier weken ervoor. Trainingen zonder duur of RPE tellen niet mee.
          </p>
        </section>
      </div>
    </>
  );
}
