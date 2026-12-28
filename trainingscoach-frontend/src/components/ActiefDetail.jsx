import { useEffect, useRef, useState } from "react";
import { Footprints, X } from "lucide-react";
import * as api from "../api/client";
import { formatDateNL } from "../lib/calculations";
import { duur } from "../lib/dashboard";
import { dagKort } from "../lib/uiHelpers";
import { actiefGewijzigd } from "../lib/useDagactiviteit";

const klok = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
const KEUZES = [["niet", "Niet"], ["licht", "Licht"], ["gewoon", "Gewoon"], ["zwaar", "Zwaar"]];

/**
 * Wanneer je buiten je trainingen om actief was, en hoe zwaar dat telt, in een
 * pop-up. `actief` komt uit useDagactiviteit; `onWandeling` haalt je trainingen
 * opnieuw op nadat er een bij is gekomen.
 */
export default function ActiefDetail({ actief, van, tot, lopend, onWandeling, onClose }) {
  const sluit = useRef(null);
  useEffect(() => { sluit.current?.focus(); }, []);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState("");
  const doe = async (actie) => {
    setBezig(true);
    setFout("");
    try {
      await actie();
      actiefGewijzigd();
    } catch (err) {
      setFout(err.message);
    }
    setBezig(false);
  };
  const kies = (datum, keuze) => doe(() => api.kiesDagactiviteit(datum, keuze));
  const wandeling = (datum, begin, eind) => doe(async () => {
    await api.maakWandeling(datum, begin, eind);
    await onWandeling?.();
  });
  return (
    <div className="tc-detail-overlay" onClick={onClose}>
      <div className="tc-detail-panel tc-detail-smal" role="dialog" aria-modal="true" aria-label="Actief overdag"
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <div className="tc-detail-head">
          <div>
            <h2 className="tc-title" style={{ marginBottom: 2 }}>Actief overdag: {duur(actief.minuten)}</h2>
            <span className="tc-history-detail">
              {lopend ? "deze week" : `${formatDateNL(van)} tot en met ${formatDateNL(tot)}`}, {actief.punten} punten in je belasting
            </span>
          </div>
          <button ref={sluit} className="tc-icon-btn" title="Sluiten" onClick={onClose}><X size={18} /></button>
        </div>
        {fout && <div className="tc-error"><span>Opslaan is niet gelukt: {fout}</span></div>}
        {actief.dagen.length === 0
          ? <p className="tc-import-help">Geen langere periodes met een verhoogde hartslag buiten je trainingen.</p>
          : <p className="tc-import-help">Hoe zwaar was het voor je lijf?</p>}
        {actief.dagen.map((d) => (
          <section className="tc-actief-dag" key={d.datum} aria-label={dagKort(d.datum)}>
            <div className="tc-actief-kop">
              <strong>{dagKort(d.datum)}</strong>
              <span>{duur(d.minuten)}</span>
              <b>{d.punten} punten</b>
            </div>
            {d.controleren && (
              <p className="tc-actief-vraag">
                Je hartslag was de nacht ervoor al duidelijk hoger dan normaal. Was je ziek, kies dan Niet. Tot je kiest telt deze dag niet mee.
              </p>
            )}
            <div className="tc-subtabs tc-lijnkeuze" role="group" aria-label={`Hoe zwaar was ${dagKort(d.datum)}`}>
              {KEUZES.map(([id, naam]) => {
                const aan = !d.controleren && (d.keuze ?? "gewoon") === id;
                return (
                  <button key={id} className={"tc-subtab" + (aan ? " active-cardio" : "")} aria-pressed={aan} disabled={bezig} onClick={() => kies(d.datum, id)}>{naam}</button>
                );
              })}
            </div>
            <details>
              <summary>{klok(d.periodes[0].begin)} tot {klok(d.periodes.at(-1).eind)}{d.periodes.length > 1 && `, ${d.periodes.length} periodes`}</summary>
              {d.periodes.map((p) => (
                <div className="tc-actief-rij" key={p.begin}>
                  <span>{klok(p.begin)} tot {klok(p.eind)}<small>{p.minuten} min, gemiddeld {p.hartslag} bpm</small></span>
                  <button className="tc-btn tc-btn-ghost tc-btn-sm" disabled={bezig} onClick={() => wandeling(d.datum, p.begin, p.eind)}><Footprints size={14} /> Was wandelen</button>
                </div>
              ))}
              {d.periodes.length > 1 && (
                <button className="tc-btn tc-btn-ghost tc-btn-sm" disabled={bezig} onClick={() => wandeling(d.datum, d.periodes[0].begin, d.periodes.at(-1).eind)}>
                  <Footprints size={14} /> Alles samen was één wandeling
                </button>
              )}
            </details>
          </section>
        ))}
        <div className="tc-import-help">
          <p>
            Dit zijn periodes van minstens tien minuten waarin je hartslag duidelijk boven rust lag. Je trainingen zijn eruit gehaald.
          </p>
          <p>
            De punten worden berekend zoals bij een wandeling, en daarvan telt bij Licht een kwart mee, bij Gewoon de helft en bij Zwaar
            driekwart. Niet alles, omdat je hartslag ook stijgt door warmte, stress of tillen. Kies je niets, dan is het Gewoon.
          </p>
          <p>
            Was het een wandeling, dan komt die bij je trainingen te staan en telt hij volledig mee. Verwijder je hem daar, dan staat hij hier weer.
          </p>
        </div>
      </div>
    </div>
  );
}
