import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Loader2, X } from "lucide-react";
import * as api from "../api/client";
import CoachOordeel from "./shared/CoachOordeel";
import Stat from "./shared/Stat";
import { formatDateNL } from "../lib/calculations";
import { AS, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";
import { komma, timeOfDayLabel } from "../lib/uiHelpers";

const setTekst = (s) => (s.weight ? `${komma(s.weight)} kg × ${s.reps}` : `${s.reps}×`);
/** Gelijke sets in dezelfde vorm als het plan, zodat je ze in één oogopslag naast elkaar legt. */
function setsTekst(sets) {
  const [eerste] = sets;
  const gelijk = sets.length > 1 && sets.every((s) => s.weight === eerste.weight && s.reps === eerste.reps);
  if (!gelijk) return sets.map(setTekst).join(", ");
  return `${sets.length} × ${eerste.reps}${eerste.weight ? ` op ${komma(eerste.weight)} kg` : ""}`;
}
const klok = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

function planTekst(d) {
  const aantal = d.sets && d.herhalingen ? `${d.sets} × ${d.herhalingen}` : d.herhalingen ? `${d.herhalingen}×` : "";
  const gewicht = d.gewichtKg ? `${komma(d.gewichtKg)} kg` : "";
  return [aantal, gewicht].filter(Boolean).join(" op ") || "–";
}

/** Alles over één krachttraining, in hetzelfde paneel als de analyse van een rit. */
export default function KrachtDetail({ logId, onClose }) {
  const [data, setData] = useState(null);
  const [fout, setFout] = useState("");

  useEffect(() => {
    let weg = false;
    setData(null);
    setFout("");
    api.getKrachtDetail(logId).then((d) => { if (!weg) setData(d); }, (e) => { if (!weg) setFout(e.message); });
    return () => { weg = true; };
  }, [logId]);

  return (
    <div className="tc-detail-overlay" onClick={onClose}>
      <div className="tc-detail-panel" role="dialog" aria-label="Analyse krachttraining" onClick={(e) => e.stopPropagation()}>
        {fout ? (
          <>
            <div className="tc-error"><span>{fout}</span></div>
            <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={onClose}>Sluiten</button>
          </>
        ) : !data ? (
          <div className="tc-import-help" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Loader2 className="spin" size={15} /> Analyse laden…
          </div>
        ) : (
          <Inhoud key={data.sessie.id} data={data} onClose={onClose} />
        )}
      </div>
    </div>
  );
}

function Inhoud({ data, onClose }) {
  const { sessie, berekend, oefeningen, plan, hartslag, eerder, feedback } = data;
  const inGrafiek = oefeningen.flatMap((o) => o.sets.map((s, i) => ({ ...s, naam: o.naam, nr: i + 1 }))).filter((s) => s.tMin !== null);
  // De punten staan een halve minuut uit elkaar; noem een set bij het punt waar hij bij hoort.
  const bijTijd = (t) => {
    const set = inGrafiek.find((s) => Math.abs(s.tMin - t) <= 0.5);
    return `na ${Math.round(t)} min${set ? `, ${set.naam} set ${set.nr} klaar` : ""}`;
  };
  const metPlan = oefeningen.some((o) => o.gepland);

  return (
    <>
      <div className="tc-detail-head">
        <div>
          <h2 className="tc-title" style={{ marginBottom: 2 }}>{sessie.dayName || "Krachttraining"}</h2>
          <span className="tc-history-detail">
            {formatDateNL(sessie.date)}
            {sessie.timeOfDay ? ` · ${timeOfDayLabel(sessie.timeOfDay)}` : ""}
            {sessie.notes ? ` · ${sessie.notes}` : ""}
          </span>
        </div>
        <button className="tc-icon-btn" onClick={onClose} title="Sluiten"><X size={18} /></button>
      </div>

      <div className="tc-detail-stats">
        <Stat label="Duur" value={sessie.durationMin ? `${sessie.durationMin} min` : "–"} />
        <Stat label="Sets" value={berekend.aantalSets} />
        <Stat label="Volume" value={berekend.volumeKg ? `${berekend.volumeKg.toLocaleString("nl-NL")} kg` : "–"} unit="gewicht × herhalingen" />
        <Stat label="Hartslag" value={hartslag ? `${hartslag.gemiddeld}/${hartslag.max}` : "–"} unit="gemiddeld/hoogste" />
        <Stat label="RPE" value={sessie.rpe ?? "–"} />
        <Stat label="Belasting" value={berekend.sRpe ?? "–"} unit="duur × RPE" />
        {berekend.tussenSetsSec && <Stat label="Tussen sets" value={klok(berekend.tussenSetsSec)} unit="gemiddeld, set inbegrepen" />}
      </div>

      <h3 className="tc-section-title">Hartslag</h3>
      {hartslag?.verloop.length > 1 ? (
        <>
          <div className="tc-chart-wrap">
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={hartslag.verloop} margin={{ top: 5, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                <XAxis dataKey="tMin" type="number" domain={[0, "dataMax"]} stroke={AS} fontSize={12} unit=" min" tickFormatter={Math.round} />
                <YAxis stroke={AS} fontSize={12} width={40} domain={["dataMin - 5", "dataMax + 5"]} />
                <Tooltip contentStyle={TOOLTIP} labelFormatter={bijTijd} />
                {inGrafiek.map((s) => (
                  <ReferenceLine key={`${s.naam}-${s.nr}`} x={s.tMin} stroke={KLEUR.oranje} strokeDasharray="4 3" ifOverflow="hidden" />
                ))}
                <Line type="monotone" dataKey="gemHartslag" name="Hartslag" stroke={KLEUR.rood} strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="tc-import-help">
            {inGrafiek.length > 0
              ? "Elke oranje streep is een set die je afvinkte. Ga over de lijn om te zien welke."
              : "Bij deze training is niet bewaard wanneer je een set afvinkte. Gebruik Start training en vink je sets meteen af, dan staan ze hier als strepen in de grafiek."}
          </p>
        </>
      ) : (
        <p className="tc-import-help">Bij deze training is geen hartslag gevonden.</p>
      )}

      <h3 className="tc-section-title">Oefeningen</h3>
      {plan?.omschrijving && <p className="tc-import-help">Het plan: {plan.omschrijving}</p>}
      <div className="tc-import-table">
        <table className="tc-table">
          <thead><tr><th>Oefening</th><th>Gedaan</th>{metPlan && <th>Gepland</th>}<th>Vorige keer</th></tr></thead>
          <tbody>
            {oefeningen.map((o, i) => (
              <tr key={`${o.naam}-${i}`}>
                <td>{o.naam}</td>
                <td className="tc-mono">{setsTekst(o.sets)}</td>
                {metPlan && <td className="tc-mono">{o.gepland ? planTekst(o.gepland) : "–"}</td>}
                <td className="tc-mono">
                  {o.vorige ? setsTekst(o.vorige.sets) : "–"}
                  {o.vorige && <div className="tc-table-sublabel">{formatDateNL(o.vorige.datum)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {eerder.length > 0 && (
        <>
          <h3 className="tc-section-title">Eerdere keren {sessie.dayName}</h3>
          <div className="tc-import-table">
            <table className="tc-table">
              <thead><tr><th>Datum</th><th>Duur</th><th>Volume</th><th>Gem. HR</th><th>RPE</th></tr></thead>
              <tbody>
                {eerder.map((e) => (
                  <tr key={e.id}>
                    <td>{formatDateNL(e.datum)}</td>
                    <td className="tc-mono">{e.durationMin ? `${e.durationMin} min` : "–"}</td>
                    <td className="tc-mono">{e.volumeKg ? `${e.volumeKg.toLocaleString("nl-NL")} kg` : "–"}</td>
                    <td className="tc-mono">{e.gemHartslag ?? "–"}</td>
                    <td className="tc-mono">{e.rpe ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <CoachOordeel bewaard={feedback} vraag={(force) => api.getKrachtFeedback(sessie.id, force)}
        uitleg="Vraag de coach om deze training te beoordelen. Hij legt je sets naast het plan en de vorige keer, en kijkt naar je RPE en hartslag." />
    </>
  );
}
