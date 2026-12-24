import { useState, useEffect } from "react";
import * as api from "../api/client";
import CollapsibleCard from "./shared/CollapsibleCard";

const AANBIEDER = { gemini: "Google Gemini", anthropic: "Anthropic Claude" };

/**
 * Welk taalmodel de coach gebruikt.
 *
 * De lijst komt van de aanbieder zelf, dus een nieuw model staat er vanzelf
 * tussen zodra je sleutel het mag gebruiken.
 */
export default function CoachModelPanel() {
  const [data, setData] = useState(null);
  const [bezig, setBezig] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.getCoachModellen().then(setData).catch((e) => setError(e.message));
  }, []);

  async function kies(model) {
    setBezig(true);
    setError("");
    try {
      const inGebruik = await api.saveCoachModel(model || null);
      setData((d) => ({ ...d, gekozen: model || null, inGebruik }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBezig(false);
    }
  }

  const modellen = data?.modellen || [];
  const gekozen = data?.gekozen || "";
  const aanbieders = [...new Set(modellen.map((m) => m.provider))];

  return (
    <CollapsibleCard
      id="schema-coachmodel"
      title="Model van de coach"
      subtitle={data ? data.inGebruik?.model || "geen sleutel ingesteld" : error ? "niet opgehaald" : "laden…"}
    >
      {error && <div className="tc-error"><span>{error}</span></div>}
      {data && !data.inGebruik?.configured && <p className="tc-import-help">{data.inGebruik?.error}</p>}
      {data?.fouten?.map((f) => <p key={f} className="tc-import-help">Kon de lijst niet ophalen. {f}</p>)}
      {data?.standaard && (
        <>
          <label className="tc-label" htmlFor="coach-model">Model</label>
          <select id="coach-model" className="tc-input" value={gekozen} disabled={bezig} onChange={(e) => kies(e.target.value)}>
            <option value="">Standaard ({data.standaard})</option>
            {gekozen && !modellen.some((m) => m.id === gekozen) && <option value={gekozen}>{gekozen}</option>}
            {aanbieders.map((p) => (
              <optgroup key={p} label={AANBIEDER[p] || p}>
                {modellen.filter((m) => m.provider === p).map((m) => (
                  <option key={m.id} value={m.id}>{m.naam}{m.naam === m.id ? "" : ` (${m.id})`}</option>
                ))}
              </optgroup>
            ))}
          </select>
          <p className="tc-history-detail">
            Dit geldt vanaf je volgende vraag, ook voor de automatische planning. Een groter model denkt
            vaak beter na, maar is trager en duurder. Bij elk antwoord van de coach staat welk model het gaf,
            zodat je kunt vergelijken.
          </p>
        </>
      )}
    </CollapsibleCard>
  );
}
