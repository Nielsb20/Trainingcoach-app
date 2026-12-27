import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { computeAvgSpeedKmh } from "../lib/calculations";
import { duur, getal, plusDagen, snelheidVan, tempoTekst } from "../lib/dashboard";
import { AS, kleurVan, RASTER, TOOLTIP } from "../lib/kleuren";
import { datumKort } from "../lib/uiHelpers";

const MATEN = [
  { naam: "Afstand", eenheid: "km", van: (c) => c.distance_km },
  { naam: "Duur", eenheid: "min", van: (c) => c.duration_min },
  { naam: "Snelheid", eenheid: "km/u", van: (c) => computeAvgSpeedKmh(c.distance_km, c.duration_min) },
  { naam: "Vermogen", eenheid: "W", van: (c) => c.avg_power },
  { naam: "Hartslag", eenheid: "bpm", van: (c) => c.avg_hr },
];
const som = (lijst, veld) => lijst.reduce((s, c) => s + (c[veld] || 0), 0);
const teken = (v, tekst) => (!/[1-9]/.test(tekst) ? "gelijk" : `${v > 0 ? "+" : "−"}${tekst}`);

/** Eén sport over langere tijd: een lijn per training, en vier weken naast de vier ervoor. */
export default function SportVerloop({ sport, logs, vandaag }) {
  const [gekozen, setGekozen] = useState(null);
  // Eén punt is geen verloop, dus een maat telt vanaf twee metingen.
  const maten = MATEN.filter((m) => logs.filter((c) => m.van(c)).length > 1);
  const maat = maten.find((m) => m.naam === gekozen) || maten[0];
  const punten = maat && [...logs].sort((a, b) => (a.date < b.date ? -1 : 1)).filter((c) => maat.van(c)).map((c) => ({ kort: datumKort(c.date), waarde: maat.van(c) }));

  const nuVanaf = plusDagen(vandaag, -27);
  const nu = logs.filter((c) => c.date >= nuVanaf && c.date <= vandaag);
  const toen = logs.filter((c) => c.date >= plusDagen(vandaag, -55) && c.date < nuVanaf);
  const rij = (naam, a, b, toon) => ({ naam, nu: a ? toon(a) : "–", toen: b ? toon(b) : "–", verschil: a && b ? teken(a - b, toon(Math.abs(a - b))) : "–" });
  const [snelNu, snelToen] = [snelheidVan(nu), snelheidVan(toen)];
  const rijen = [
    rij("Trainingen", nu.length, toen.length, (v) => getal(v)),
    rij("Tijd", som(nu, "duration_min"), som(toen, "duration_min"), duur),
    rij("Afstand", som(nu, "distance_km"), som(toen, "distance_km"), (v) => `${getal(v, 1)} km`),
    // Een verschil in minuten per kilometer is niet het tempo van het verschil in snelheid.
    { ...rij("Snelheid", snelNu, snelToen, (v) => `${getal(v, 1)} km/u`),
      ...(sport === "Hardlopen" && { naam: "Tempo", nu: snelNu ? tempoTekst(sport, snelNu) : "–", toen: snelToen ? tempoTekst(sport, snelToen) : "–",
        verschil: snelNu && snelToen ? teken(3600 / snelNu - 3600 / snelToen, `${Math.round(Math.abs(3600 / snelNu - 3600 / snelToen))} s`) : "–" }) },
  ].filter((r) => r.nu !== "–" || r.toen !== "–");

  return (
    <section aria-label={`Verloop ${sport}`}>
      <h2 className="tc-section-title">Verloop per training</h2>
      {maat ? (
        <div className="tc-chart-wrap">
          {maten.length > 1 && (
            <div className="tc-subtabs tc-lijnkeuze" role="group" aria-label="Wat je ziet">
              {maten.map((m) => (
                <button key={m.naam} className={"tc-subtab" + (m === maat ? " active-event" : "")} aria-pressed={m === maat} onClick={() => setGekozen(m.naam)}>{m.naam}</button>
              ))}
            </div>
          )}
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={punten} margin={{ top: 5, right: 20, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
              <XAxis dataKey="kort" stroke={AS} fontSize={11} minTickGap={24} />
              <YAxis stroke={AS} fontSize={12} width={66} unit={` ${maat.eenheid}`} domain={["Snelheid", "Vermogen", "Hartslag"].includes(maat.naam) ? ["auto", "auto"] : [0, "auto"]} />
              <Tooltip contentStyle={TOOLTIP} formatter={(v) => [`${getal(v, v % 1 ? 1 : 0)} ${maat.eenheid}`, maat.naam]} />
              <Line type="monotone" dataKey="waarde" stroke={kleurVan(sport)} strokeWidth={2} dot={{ r: 3, fill: kleurVan(sport) }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : <p className="tc-import-help">Na twee trainingen zie je hier het verloop.</p>}
      <h2 className="tc-section-title">Laatste 4 weken</h2>
      {rijen.length ? (
        <div className="tc-tabel-tegel">
          <table className="tc-table tc-table-smal">
            <thead><tr><th /><th>Laatste 4</th><th>4 ervoor</th><th>Verschil</th></tr></thead>
            <tbody>
              {rijen.map((r) => (
                <tr key={r.naam}><td>{r.naam}</td><td className="tc-mono">{r.nu}</td><td className="tc-mono">{r.toen}</td><td className="tc-mono">{r.verschil}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="tc-import-help">Geen {sport.toLowerCase()} in de laatste acht weken.</p>}
    </section>
  );
}
