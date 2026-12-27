import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatDateNL } from "../../lib/calculations";

/** Welke week je ziet, met een knop naar de vorige en de volgende. */
export default function WeekKop({ van, tot, lopend, magTerug = true, magVerder, blader }) {
  return (
    <div className="tc-planner-nav">
      <button className="tc-btn tc-btn-ghost tc-btn-sm" aria-label="Vorige week" disabled={!magTerug} onClick={() => blader(-1)}><ChevronLeft size={14} /></button>
      <span className="tc-planner-range">{lopend ? "Deze week, " : ""}{formatDateNL(van)} tot en met {formatDateNL(tot)}</span>
      <button className="tc-btn tc-btn-ghost tc-btn-sm" aria-label="Volgende week" disabled={!magVerder} onClick={() => blader(1)}><ChevronRight size={14} /></button>
    </div>
  );
}
