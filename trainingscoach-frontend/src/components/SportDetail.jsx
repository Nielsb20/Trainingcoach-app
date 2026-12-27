import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import CijferTegels from "./shared/CijferTegels";
import { duur, getal, krachtNaam, krachtRegel, sportVan, trainingenIn } from "../lib/dashboard";
import { kleurVan } from "../lib/kleuren";
import { datumKort } from "../lib/uiHelpers";

const AANTAL = 20;

const cardioRegel = (c) => [
  c.duration_min && `${Math.round(c.duration_min)} min`,
  c.distance_km && `${getal(c.distance_km, 1)} km`,
  c.avg_power && `${Math.round(c.avg_power)} W`,
  c.avg_hr && `${Math.round(c.avg_hr)} bpm`,
  c.rpe && `RPE ${String(c.rpe).replace(".", ",")}`,
].filter(Boolean).join(" · ");

/**
 * De trainingen achter "Trainingen per sport", in een pop-up. `sporten` komt uit
 * perSport, zodat de cijfers hier dezelfde zijn als op de tegel.
 */
export default function SportDetail({ begin, periode, sporten, cardioLogs, workoutLogs, vandaag, dagen, onOpenSession, onOpenKracht, onClose }) {
  const [sport, setSport] = useState(begin);
  const [alles, setAlles] = useState(false);
  const sluit = useRef(null);
  useEffect(() => { sluit.current?.focus(); }, []);

  const gekozen = sporten.filter((s) => !sport || s.sport === sport);
  const totaal = (veld) => gekozen.reduce((s, x) => s + (x[veld] || 0), 0);
  const lijst = trainingenIn(cardioLogs, workoutLogs, vandaag, dagen).filter((t) => !sport || t.sport === sport);
  const kies = (s) => { setSport(s); setAlles(false); };

  return (
    <div className="tc-detail-overlay" onClick={onClose}>
      <div className="tc-detail-panel tc-detail-smal" role="dialog" aria-modal="true" aria-label={sport || "Alle trainingen"}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <div className="tc-detail-head">
          <div>
            <h2 className="tc-title" style={{ marginBottom: 2 }}>{sport || "Alle trainingen"}</h2>
            <span className="tc-history-detail">{periode}</span>
          </div>
          <button ref={sluit} className="tc-icon-btn" title="Sluiten" onClick={onClose}><X size={18} /></button>
        </div>

        {sporten.length > 1 && (
          <div className="tc-subtabs" role="group" aria-label="Sport">
            {[null, ...sporten.map((s) => s.sport)].map((s) => (
              <button key={s || "alles"} className={"tc-subtab" + (s === sport ? " active-event" : "")} aria-pressed={s === sport} onClick={() => kies(s)}>
                {s || "Alles"}
              </button>
            ))}
          </div>
        )}

        <CijferTegels tegels={[
          { kleur: "blauw", titel: "Trainingen", waarde: totaal("aantal") },
          { kleur: "teal", titel: "Tijd", waarde: totaal("minuten") ? duur(totaal("minuten")) : "–" },
          totaal("km") > 0 && { kleur: "paars", titel: "Afstand", waarde: getal(totaal("km"), 1), eenheid: "km" },
          sport === "Kracht" && { kleur: "oranje", titel: "Getild", waarde: getal(totaal("kg")), eenheid: "kg" },
        ]} />

        <div className="tc-trainingen">
          {(alles ? lijst : lijst.slice(0, AANTAL)).map(({ log, sport: s }) => {
            const kracht = s === "Kracht";
            return (
              <div className="tc-training" key={`${s}-${log.id}`}>
                <button className="tc-training-open" title="Bekijk de analyse" onClick={() => (kracht ? onOpenKracht : onOpenSession)?.(log.id)}>
                  <strong style={{ color: kleurVan(s) }}>{datumKort(log.date)}</strong>
                  <span>
                    {kracht ? krachtNaam(log.dayName) : log.type || sportVan(log.type)}
                    <small>{kracht ? krachtRegel(log) : cardioRegel(log)}</small>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
        {lijst.length > AANTAL && (
          <button className="tc-link-btn" onClick={() => setAlles(!alles)}>{alles ? "Toon minder" : `Toon alle ${lijst.length} trainingen`}</button>
        )}
      </div>
    </div>
  );
}
