import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import * as api from "../api/client";

/**
 * Vraagt om het wachtwoord zolang dit apparaat op slot zit.
 *
 * De app laadt pas als hij open mag. Gaat hij onderweg op slot (het wachtwoord
 * is op een ander apparaat gewijzigd), dan komt het scherm eroverheen en blijft
 * de app eronder staan: een rit die bezig is mag daar niet door stoppen.
 */
export default function Slot({ children }) {
  const [stand, setStand] = useState("laden"); // laden | dicht | open
  const [gestart, setGestart] = useState(false);

  useEffect(() => {
    // Geen antwoord: laat de app door, die legt zelf uit dat de server weg is.
    api.getSlot().then((s) => setStand(s.open ? "open" : "dicht"), () => setStand("open"));
    const opSlot = () => setStand("dicht");
    window.addEventListener(api.OP_SLOT, opSlot);
    return () => window.removeEventListener(api.OP_SLOT, opSlot);
  }, []);

  useEffect(() => { if (stand === "open") setGestart(true); }, [stand]);

  if (stand === "laden") {
    return <div className="tc-loading"><Loader2 className="spin" size={22} /><span>Laden…</span></div>;
  }
  return (
    <>
      {(stand === "open" || gestart) && children}
      {stand === "dicht" && <Ontgrendel onOpen={() => setStand("open")} />}
    </>
  );
}

function Ontgrendel({ onOpen }) {
  const [wachtwoord, setWachtwoord] = useState("");
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState("");

  async function open(e) {
    e.preventDefault();
    setBezig(true);
    setFout("");
    try {
      await api.openSlot(wachtwoord);
      onOpen();
    } catch (err) {
      setFout(err.message);
      setBezig(false);
    }
  }

  return (
    <div className="tc-slot" role="dialog" aria-modal="true" aria-labelledby="slot-titel">
      <form className="tc-tile tc-tile-navy" onSubmit={open}>
        <img className="tc-brand-mark" src="/logo.svg" alt="BrouwerPower" />
        <h1 id="slot-titel" className="tc-title">Trainingscoach</h1>
        <label className="tc-label" htmlFor="slot-wachtwoord">Wachtwoord</label>
        <input id="slot-wachtwoord" className="tc-input" type="password" autoComplete="current-password" autoFocus
          value={wachtwoord} onChange={(e) => setWachtwoord(e.target.value)} />
        {fout && <p className="tc-error" role="alert">{fout}</p>}
        <button className="tc-btn tc-btn-cardio" disabled={bezig || !wachtwoord}>{bezig ? "Openen…" : "Openen"}</button>
        <p className="tc-import-help">Dit apparaat blijft daarna een jaar open.</p>
      </form>
    </div>
  );
}
