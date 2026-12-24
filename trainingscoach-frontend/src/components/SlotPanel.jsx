import { useEffect, useState } from "react";
import CollapsibleCard from "./shared/CollapsibleCard";
import * as api from "../api/client";

/** Het wachtwoord instellen, wijzigen of weghalen, en dit apparaat op slot zetten. */
export default function SlotPanel() {
  const [ingesteld, setIngesteld] = useState(null);
  const [huidig, setHuidig] = useState("");
  const [nieuw, setNieuw] = useState("");
  const [herhaal, setHerhaal] = useState("");
  const [fout, setFout] = useState("");
  const [gelukt, setGelukt] = useState("");

  useEffect(() => { api.getSlot().then((s) => setIngesteld(s.ingesteld), () => {}); }, []);

  async function doe(actie, melding) {
    setFout("");
    setGelukt("");
    try {
      const s = await actie();
      setIngesteld(s.ingesteld);
      setHuidig(""); setNieuw(""); setHerhaal("");
      setGelukt(melding);
    } catch (err) {
      setFout(err.message);
    }
  }

  function bewaar(e) {
    e.preventDefault();
    if (nieuw !== herhaal) {
      setGelukt("");
      setFout("De twee nieuwe wachtwoorden zijn niet gelijk.");
      return;
    }
    doe(() => api.setSlot(nieuw, huidig), ingesteld ? "Wachtwoord gewijzigd ✓" : "De app zit op slot ✓");
  }

  if (ingesteld === null) return null;
  return (
    <CollapsibleCard id="schema-slot" title="Wachtwoord"
      subtitle={ingesteld ? "aan, dit apparaat is ontgrendeld" : "uit, iedereen op je netwerk kan erin"}>
      <p className="tc-import-help" style={{ marginTop: 0 }}>
        Met een wachtwoord kan alleen wie het kent bij je gegevens. Je vult het één keer per apparaat in.
        {ingesteld && " Wijzig je het, dan moeten andere apparaten het nieuwe invullen."}
        {!ingesteld && " Haal je Garmin automatisch op, zorg dan dat de map met het script ook de laatste versie heeft."}
      </p>
      <form onSubmit={bewaar}>
        {ingesteld && (
          <>
            <label className="tc-label" htmlFor="slot-huidig">Huidig wachtwoord</label>
            <input id="slot-huidig" className="tc-input" type="password" autoComplete="current-password"
              value={huidig} onChange={(e) => setHuidig(e.target.value)} />
          </>
        )}
        <div className="tc-form-row">
          <div>
            <label className="tc-label" htmlFor="slot-nieuw">Nieuw wachtwoord (minstens 8 tekens)</label>
            <input id="slot-nieuw" className="tc-input" type="password" autoComplete="new-password"
              value={nieuw} onChange={(e) => setNieuw(e.target.value)} />
          </div>
          <div>
            <label className="tc-label" htmlFor="slot-herhaal">Nog een keer</label>
            <input id="slot-herhaal" className="tc-input" type="password" autoComplete="new-password"
              value={herhaal} onChange={(e) => setHerhaal(e.target.value)} />
          </div>
        </div>
        {fout && <div className="tc-error" role="alert"><span>{fout}</span></div>}
        <div className="tc-actionbar">
          <button className="tc-btn tc-btn-cardio" disabled={!nieuw || !herhaal || (ingesteld && !huidig)}>
            {ingesteld ? "Wachtwoord wijzigen" : "Wachtwoord instellen"}
          </button>
          {ingesteld && (
            <>
              <button type="button" className="tc-btn tc-btn-ghost tc-btn-sm" disabled={!huidig}
                onClick={() => doe(() => api.removeSlot(huidig), "Het wachtwoord is weg ✓")}>Weghalen</button>
              <button type="button" className="tc-btn tc-btn-ghost tc-btn-sm"
                onClick={() => api.closeSlot().then(() => window.location.reload(), (err) => setFout(err.message))}>
                Dit apparaat op slot</button>
            </>
          )}
          {gelukt && <span className="tc-saved-flash" role="status">{gelukt}</span>}
        </div>
      </form>
      {ingesteld && (
        <p className="tc-import-help">
          Vergeten? Draai op de server <code>docker exec trainingscoach node scripts/wachtwoord-weghalen.js</code>.
        </p>
      )}
    </CollapsibleCard>
  );
}
