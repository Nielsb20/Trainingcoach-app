import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import BelastingLijst from "./shared/BelastingLijst";
import BelastingUitleg from "./shared/BelastingUitleg";
import { formatDateNL } from "../lib/calculations";

/** Waar de belasting van een week uit bestaat, in een pop-up. */
export default function BelastingDetail({ week, actief, onActief, lopend, onOpenSession, onOpenKracht, onClose }) {
  const sluit = useRef(null);
  useEffect(() => { sluit.current?.focus(); }, []);
  return (
    <div className="tc-detail-overlay" onClick={onClose}>
      <div className="tc-detail-panel tc-detail-smal" role="dialog" aria-modal="true" aria-label="Waar je belasting uit bestaat"
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <div className="tc-detail-head">
          <div>
            <h2 className="tc-title" style={{ marginBottom: 2 }}>Belasting: {week.punten} punten</h2>
            <span className="tc-history-detail">
              {lopend ? "deze week" : `${formatDateNL(week.van)} tot en met ${formatDateNL(week.tot)}`}
              {week.normaal && `, normaal ${week.normaal} per week`}
            </span>
          </div>
          <button ref={sluit} className="tc-icon-btn" title="Sluiten" onClick={onClose}><X size={18} /></button>
        </div>
        <BelastingLijst week={week} actief={actief} onActief={onActief} onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} />
        <BelastingUitleg />
      </div>
    </div>
  );
}
