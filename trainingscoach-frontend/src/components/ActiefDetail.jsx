import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { formatDateNL } from "../lib/calculations";
import { duur } from "../lib/dashboard";
import { dagKort } from "../lib/uiHelpers";

const klok = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });

/** Wanneer je buiten je trainingen om actief was, in een pop-up. `actief` komt uit useDagactiviteit. */
export default function ActiefDetail({ actief, van, tot, lopend, onClose }) {
  const sluit = useRef(null);
  useEffect(() => { sluit.current?.focus(); }, []);
  return (
    <div className="tc-detail-overlay" onClick={onClose}>
      <div className="tc-detail-panel tc-detail-smal" role="dialog" aria-modal="true" aria-label="Actief overdag"
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <div className="tc-detail-head">
          <div>
            <h2 className="tc-title" style={{ marginBottom: 2 }}>Actief overdag: {duur(actief.minuten)}</h2>
            <span className="tc-history-detail">
              {lopend ? "deze week" : `${formatDateNL(van)} tot en met ${formatDateNL(tot)}`}, {actief.punten} punten, {actief.gemeten} {actief.gemeten === 1 ? "dag" : "dagen"} gemeten
            </span>
          </div>
          <button ref={sluit} className="tc-icon-btn" title="Sluiten" onClick={onClose}><X size={18} /></button>
        </div>
        {actief.dagen.length === 0 && <p className="tc-import-help">Geen langere periodes met een verhoogde hartslag buiten je trainingen.</p>}
        <div className="tc-trainingen">
          {actief.dagen.flatMap((d) => d.periodes.map((p, i) => (
            <div className="tc-training" key={p.begin}>
              <div className="tc-training-open tc-actief-rij">
                <strong>{i === 0 ? dagKort(d.datum) : ""}</strong>
                <span>{klok(p.begin)} tot {klok(p.eind)}<small>{p.minuten} min, gemiddeld {p.hartslag} bpm</small></span>
                <b className="tc-training-punten">{p.punten}</b>
              </div>
            </div>
          )))}
        </div>
        <div className="tc-import-help">
          <p>
            Dit zijn periodes van minstens tien minuten waarin je hartslag duidelijk boven rust lag. Je trainingen zijn eruit
            gehaald. De punten zijn berekend zoals bij een wandeling op hartslag.
          </p>
          <p>
            Ze tellen nog niet mee in je belasting en je vorm. Je hartslag stijgt ook door stress, warmte, koffie of ziekte,
            en bij zwaar tillen juist minder dan je zou denken. Kijk dus eerst of het klopt met hoe zo’n dag voelde.
          </p>
        </div>
      </div>
    </div>
  );
}
