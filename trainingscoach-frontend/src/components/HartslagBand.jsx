import { useEffect, useState, useSyncExternalStore } from "react";
import { HeartPulse, Loader2 } from "lucide-react";
import { gooiOpnameWeg, koppelBand, opnameNu, rondOpnameAf, volgOpname } from "../lib/hartslagOpname";

/** Houdt het scherm aan: gaat een telefoon op slot, dan stopt de verbinding met de band. */
function useSchermAan(aan) {
  useEffect(() => {
    if (!aan || !navigator.wakeLock) return undefined;
    let slot = null;
    let klaar = false;
    const vraag = async () => {
      try {
        const nieuw = await navigator.wakeLock.request("screen");
        if (klaar) nieuw.release(); else slot = nieuw;
      } catch { /* mag niet: dan houdt de sporter zelf het scherm aan */ }
    };
    const terug = () => { if (document.visibilityState === "visible") vraag(); };
    vraag();
    document.addEventListener("visibilitychange", terug);
    return () => { klaar = true; document.removeEventListener("visibilitychange", terug); slot?.release(); };
  }, [aan]);
}

/**
 * Een hartslagband bij krachttraining, rechtstreeks over bluetooth.
 *
 * Log je op ditzelfde apparaat, dan gaat de opname mee als je de training
 * opslaat. De losse knop is voor een laptop naast het rek terwijl je op je
 * telefoon logt.
 */
export default function HartslagBand({ traint }) {
  const { status, hr, naam, fout, aantal, gemiddeld } = useSyncExternalStore(volgOpname, opnameNu);
  const [bewaard, setBewaard] = useState(false);
  useSchermAan(status === "aan");

  async function bewaren() {
    try {
      await rondOpnameAf();
      setBewaard(true);
    } catch { /* de reden staat in fout */ }
  }

  if (!navigator.bluetooth) {
    return (
      <details className="tc-import-help">
        <summary>Hartslag bij je training</summary>
        <p>
          Haal je je herstelgegevens al automatisch op uit Garmin? Dan hoef je hier niets te doen. Gebruik Start training
          en Stop training, dan komt de hartslag er bij de volgende keer ophalen vanzelf bij. Zet je in Garmin ook een krachtactiviteit aan,
          dan is hij preciezer.
        </p>
        <p>
          Wil je je hartslag live zien, dan moet de band koppelen. Deze browser kan geen bluetooth gebruiken. Op een iPhone kan Safari dat niet, en Chrome daar ook niet. Open de
          app dan in <strong>Bluefy</strong> (App Store). Dat werkt alleen als de app een adres heeft dat met https begint.
        </p>
        <p>
          Op een laptop werkt het in Chrome of Edge, met dezelfde instelling als voor je fietstrainer (zie Indoor
          training). Laat de laptop daar opnemen en log je sets gewoon op je telefoon.
        </p>
      </details>
    );
  }

  return (
    <section className="tc-card" aria-label="Hartslagband">
      <div className="tc-actionbar" style={{ marginTop: 0 }}>
        <HeartPulse size={18} style={{ color: "var(--strength)" }} />
        {status === "aan" ? (
          <>
            <span className="tc-mono" aria-label="Hartslag nu" style={{ fontSize: 22 }}>{hr ?? "–"}</span>
            <span className="tc-import-help" style={{ margin: 0 }}>
              {gemiddeld ? `gemiddeld ${gemiddeld}` : "wacht op de eerste meting"}{naam ? ` · ${naam}` : ""}
            </span>
          </>
        ) : (
          <button className="tc-btn tc-btn-ghost" disabled={status !== "uit"} onClick={() => { setBewaard(false); koppelBand(); }}>
            {status !== "uit" && <Loader2 className="spin" size={14} />}
            {status === "verbinden" ? "Verbinden…" : status === "bewaren" ? "Opslaan…" : aantal ? "Band opnieuw koppelen" : "Hartslagband koppelen"}
          </button>
        )}
        {aantal > 0 && status !== "bewaren" && (
          <>
            {!traint && <button className="tc-btn tc-btn-strength tc-btn-sm" onClick={bewaren}>Hartslag opslaan</button>}
            <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={gooiOpnameWeg}>Weggooien</button>
          </>
        )}
        {bewaard && !aantal && status === "uit" && <span className="tc-saved-flash">Hartslag opgeslagen ✓</span>}
      </div>
      {fout && <p className="tc-import-help" role="status">{fout}</p>}
      <p className="tc-import-help" style={{ marginBottom: 0 }}>
        {status === "aan"
          ? traint
            ? "De hartslag wordt opgeslagen zodra je de training opslaat. Houd het scherm aan."
            : "Log je hier, dan gaat de hartslag mee als je de training opslaat. Log je op je telefoon, klik dan na afloop hier op Hartslag opslaan. De app zet hem bij je training van vandaag."
          : "Zet eerst het uitzenden van hartslag aan. Bij de Garmin Cirqa houd je de knop ongeveer 4 tellen ingedrukt, tot het lampje oranje knippert."}
      </p>
    </section>
  );
}
