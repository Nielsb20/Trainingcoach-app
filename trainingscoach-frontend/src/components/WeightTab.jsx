import { useState, useMemo } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { Plus } from "lucide-react";
import ConfirmDeleteButton from "./shared/ConfirmDeleteButton";
import CollapsibleCard from "./shared/CollapsibleCard";
import CijferTegels from "./shared/CijferTegels";
import { todayStr, formatDateNL } from "../lib/calculations";
import { komma, uid } from "../lib/uiHelpers";
import { AS, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";

export default function WeightTab({ weightLogs, addWeightLog, deleteWeightLog }) {
  const [date, setDate] = useState(todayStr());
  const [weight, setWeight] = useState("");
  const [alleRijen, setAlleRijen] = useState(false);
  const [bodyFat, setBodyFat] = useState("");
  const [notes, setNotes] = useState("");
  const [savedFlash, setSavedFlash] = useState(false);

  const sorted = useMemo(() => [...weightLogs].sort((a, b) => (a.date > b.date ? 1 : -1)), [weightLogs]);
  const chartData = sorted.map((w) => ({ date: w.date, label: formatDateNL(w.date), gewicht: w.weight_kg, vetpercentage: w.body_fat_pct }));
  const latest = sorted[sorted.length - 1];
  const hasBodyFat = weightLogs.some((w) => w.body_fat_pct !== null && w.body_fat_pct !== undefined);

  async function handleSubmit() {
    if (!date || !weight) return;
    const entry = { id: uid(), date, weight_kg: Number(weight), body_fat_pct: bodyFat ? Number(bodyFat) : null, notes };
    const ok = await addWeightLog(entry);
    if (ok) {
      setWeight(""); setBodyFat(""); setNotes("");
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2200);
    }
  }

  // De grafiek toont de trend; de tabel is om een losse meting na te kijken
  // of weg te gooien. Drie maanden aan regels duwde het formulier eronder van
  // het scherm.
  const RIJEN_INGEKLAPT = 8;
  const nieuwsteEerst = [...sorted].reverse();
  const zichtbaar = alleRijen ? nieuwsteEerst : nieuwsteEerst.slice(0, RIJEN_INGEKLAPT);

  return (
    <div>
      <h1 className="tc-title">Lichaamsgewicht</h1>
      <p className="tc-sub">
        Log je gewicht (bijv. vanaf je Garmin-weegschaal) om trends te zien en om vermogen-per-kilo bij het fietsen en relatieve krachtvoortgang te kunnen berekenen.
      </p>

      {weightLogs.length === 0 ? (
        <div className="tc-empty">
          <p>Nog geen gewicht gelogd.</p>
          <p className="tc-empty-hint">Voeg onderaan deze pagina je eerste meting toe.</p>
        </div>
      ) : (
        <>
          {latest && (
            <CijferTegels tegels={[
              { kleur: "paars", titel: "Laatste meting", waarde: komma(latest.weight_kg), eenheid: "kg", tekst: formatDateNL(latest.date) },
              latest.body_fat_pct != null && {
                kleur: "blauw", titel: "Vetpercentage", waarde: komma((Math.round(latest.body_fat_pct * 10) / 10).toFixed(1)), eenheid: "%",
              },
            ]} />
          )}
          <div className="tc-duo">
          <div className="tc-chart-wrap">
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={chartData}>
                <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                {/* Zonder ondergrens voor de tussenruimte schreef recharts drie
                    maanden aan datums over elkaar heen. */}
                <XAxis dataKey="label" stroke={AS} fontSize={11} minTickGap={28} interval="preserveStartEnd" />
                <YAxis yAxisId="gewicht" stroke={KLEUR.paars} fontSize={12} unit="kg" domain={["auto", "auto"]} />
                {hasBodyFat && <YAxis yAxisId="vet" orientation="right" stroke={KLEUR.blauw} fontSize={12} unit="%" domain={["auto", "auto"]} />}
                <Tooltip contentStyle={TOOLTIP} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line yAxisId="gewicht" type="monotone" dataKey="gewicht" stroke={KLEUR.paars} strokeWidth={2} dot={{ fill: KLEUR.paars, r: 3 }} name="Gewicht (kg)" connectNulls />
                {hasBodyFat && (
                  <Line yAxisId="vet" type="monotone" dataKey="vetpercentage" stroke={KLEUR.blauw} strokeWidth={2} dot={{ fill: KLEUR.blauw, r: 3 }} name="Vetpercentage (%)" connectNulls />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="tc-tabel-tegel">
          <table className="tc-table">
            <thead><tr><th>Datum</th><th>Gewicht</th><th>Vet%</th><th></th></tr></thead>
            <tbody>
              {zichtbaar.map((w) => (
                <tr key={w.id}>
                  <td>{formatDateNL(w.date)}</td>
                  <td className="tc-mono">{komma(w.weight_kg)} kg</td>
                  <td className="tc-mono">{w.body_fat_pct != null ? `${komma((Math.round(w.body_fat_pct * 10) / 10).toFixed(1))}%` : "–"}</td>
                  <td><ConfirmDeleteButton onConfirm={() => deleteWeightLog(w.id)} title="Deze meting verwijderen" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {nieuwsteEerst.length > RIJEN_INGEKLAPT && (
            <button className="tc-btn tc-btn-ghost tc-btn-sm" style={{ marginTop: 8 }} onClick={() => setAlleRijen(!alleRijen)}>
              {alleRijen ? `Toon alleen de laatste ${RIJEN_INGEKLAPT}` : `Toon alle ${nieuwsteEerst.length} metingen`}
            </button>
          )}
          </div>
          </div>
        </>
      )}

      {/* Onderaan, niet bovenaan: de meeste bezoeken zijn om de trend te zien,
          niet om te wegen — en met een weegschaal die zelf synchroniseert is dit
          formulier het uitzonderingsgeval. */}
      <CollapsibleCard id="gewicht-invoer" title="Meting toevoegen" subtitle="handmatig loggen">
        <div className="tc-form-row">
          <div>
            <label className="tc-label" htmlFor="weight-datum">Datum</label>
            <input id="weight-datum" className="tc-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className="tc-label" htmlFor="weight-gewicht-kg">Gewicht (kg)</label>
            <input id="weight-gewicht-kg" className="tc-input tc-mono" type="number" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="bv. 74.5" />
          </div>
        </div>
        <div className="tc-form-row">
          <div>
            <label className="tc-label" htmlFor="weight-vetpercentage-optioneel">Vetpercentage (optioneel)</label>
            <input id="weight-vetpercentage-optioneel" className="tc-input tc-mono" type="number" step="0.1" value={bodyFat} onChange={(e) => setBodyFat(e.target.value)} placeholder="bv. 16.2" />
          </div>
        </div>
        <label className="tc-label" htmlFor="weight-notities">Notities</label>
        <textarea id="weight-notities" className="tc-input tc-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="optioneel" />
        <div className="tc-actionbar">
          <button className="tc-btn tc-btn-event" onClick={handleSubmit}>
            <Plus size={15} /> Gewicht opslaan
          </button>
          {savedFlash && <span className="tc-saved-flash">Opgeslagen ✓</span>}
        </div>
      </CollapsibleCard>
    </div>
  );
}
