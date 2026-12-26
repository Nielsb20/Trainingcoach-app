import { useState } from "react";
import * as api from "../../api/client";

const UITLEG = { 1: "heel licht", 3: "licht", 5: "stevig", 7: "zwaar", 9: "heel zwaar", 10: "maximaal" };

/**
 * Hoe zwaar voelde deze rit? Eén tik, van 1 tot 10. Nog eens op hetzelfde cijfer
 * tikken haalt het weer weg.
 */
export default function RpeKeuze({ sessieId, waarde, vraag, onBewaard }) {
  const [gekozen, setGekozen] = useState(waarde ?? null);
  const [fout, setFout] = useState("");

  async function kies(n) {
    const vorige = gekozen;
    const nieuw = n === gekozen ? null : n;
    setGekozen(nieuw);
    setFout("");
    try {
      await api.setCardioRpe(sessieId, nieuw);
      onBewaard?.(nieuw);
    } catch (err) {
      setGekozen(vorige);
      setFout(`Opslaan mislukt: ${err.message}`);
    }
  }

  return (
    <div className="tc-rpe">
      <span>{vraag}</span>
      <div className="tc-rpe-rij" role="group" aria-label={vraag}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button key={n} aria-pressed={gekozen === n} aria-label={UITLEG[n] ? `${n}, ${UITLEG[n]}` : String(n)} onClick={() => kies(n)}>{n}</button>
        ))}
      </div>
      <span className="tc-rpe-schaal" aria-hidden="true"><span>heel licht</span><span>stevig</span><span>maximaal</span></span>
      {fout && <span role="alert">{fout}</span>}
    </div>
  );
}
