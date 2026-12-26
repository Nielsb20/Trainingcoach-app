import { useEffect, useRef } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { X } from "lucide-react";
import CijferTegels from "./shared/CijferTegels";
import { formatDateNL } from "../lib/calculations";
import { kerenVan, oefeningVoortgang } from "../lib/dashboard";
import { AS, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";
import { datumKort, komma, setsTekst, setTekst, verschilTekst } from "../lib/uiHelpers";

/** Het verloop van één oefening, in hetzelfde paneel als de analyse van een training. */
export default function OefeningDetail({ naam, workoutLogs, onOpenKracht, onClose }) {
  const sluit = useRef(null);
  // Zo staat Escape meteen aan, en lees je met een schermlezer niet door in de pagina erachter.
  useEffect(() => { sluit.current?.focus(); }, []);
  const keren = kerenVan(workoutLogs, naam);
  const stand = oefeningVoortgang(workoutLogs).find((o) => o.naam === naam);
  if (!stand) return null;
  const record = keren.reduce((a, b) => (b.kg > a.kg || (b.kg === a.kg && b.herh > a.herh) ? b : a));
  // Zonder gewicht (plank, pull-up) is een lijn op 0 kg leeg; dan zeggen de herhalingen iets.
  const inHerhalingen = keren.every((k) => !k.kg);
  const veld = inHerhalingen ? "herh" : "kg";
  const marge = inHerhalingen ? 2 : 5;
  const punten = [...keren].reverse().map((k) => ({ ...k, label: datumKort(k.datum) }));

  return (
    <div className="tc-detail-overlay" onClick={onClose}>
      <div className="tc-detail-panel tc-detail-smal" role="dialog" aria-modal="true" aria-label={`Verloop ${naam}`}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <div className="tc-detail-head">
          <div>
            <h2 className="tc-title" style={{ marginBottom: 2 }}>{naam}</h2>
            <span className="tc-history-detail">{keren.length} keer gedaan, sinds {formatDateNL(keren.at(-1).datum)}</span>
          </div>
          <button ref={sluit} className="tc-icon-btn" title="Sluiten" onClick={onClose}><X size={18} /></button>
        </div>

        <CijferTegels tegels={[
          { kleur: "oranje", titel: "Laatste keer", waarde: setTekst({ weight: stand.kg, reps: stand.herh }), tekst: datumKort(stand.datum) },
          { kleur: "teal", titel: "Verschil", waarde: verschilTekst(stand), tekst: stand.sinds ? `sinds ${datumKort(stand.sinds)}` : "nog niets om mee te vergelijken" },
          { kleur: "paars", titel: "Beste ooit", waarde: setTekst({ weight: record.kg, reps: record.herh }), tekst: datumKort(record.datum) },
        ]} />

        {keren.length > 1 && (
          <div className="tc-chart-wrap">
            <ResponsiveContainer width="100%" height={230}>
              <LineChart data={punten} margin={{ top: 5, right: 24, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={RASTER} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" stroke={AS} fontSize={12} minTickGap={28} interval="preserveStartEnd" />
                {/* Niet vanaf nul: dat drukt een opbouw van 80 naar 90 kg plat tot een streep bovenin. */}
                <YAxis stroke={AS} fontSize={12} unit={inHerhalingen ? "×" : " kg"} width={64} tickFormatter={komma} allowDecimals={!inHerhalingen}
                  domain={[(min) => Math.max(0, min - marge), (max) => max + marge]} />
                <Tooltip contentStyle={TOOLTIP} />
                <Line type="monotone" dataKey={veld} stroke={KLEUR.oranje} strokeWidth={2} dot={{ fill: KLEUR.oranje, r: 4 }}
                  name={inHerhalingen ? "Meeste herhalingen" : "Zwaarste set (kg)"} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        <div className="tc-tabel-tegel">
          <table className="tc-table tc-table-smal">
            <thead><tr><th>Datum</th><th>Sets</th><th>RPE training</th></tr></thead>
            <tbody>
              {keren.map((k) => (
                <tr key={k.id} className="tc-rij-klik" onClick={() => onOpenKracht?.(k.id)}>
                  <td><button className="tc-link-btn" title="Bekijk de hele training">{formatDateNL(k.datum)}</button></td>
                  <td className="tc-mono tc-breekt">{setsTekst(k.sets)}</td>
                  <td className="tc-mono">{k.rpe == null ? "–" : komma(k.rpe)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
