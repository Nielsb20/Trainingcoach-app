import { Loader2, RefreshCw } from "lucide-react";
import CollapsibleCard from "./shared/CollapsibleCard";
import { useGarmin } from "../lib/useGarmin";

const CRONREGEL = "* * * * * cd ~/Trainingcoach-app/trainingscoach-server && ./scripts/garmin-venv/bin/python "
  + "scripts/garmin-fetch.py --days 2 --op-verzoek >> ~/garmin-fetch.log 2>&1";

const tijd = (ms) => new Date(ms).toLocaleString("nl-NL", { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** Garmin nu ophalen, en zien wanneer dat voor het laatst lukte. */
export default function GarminPanel({ onOpgehaald }) {
  const { status, loopt, fout, haalOp, kijk } = useGarmin(onOpgehaald);

  if (!status) return null;
  return (
    <CollapsibleCard id="cardio-garmin" title="Garmin ophalen"
      subtitle={status.actief ? "ook een kwartier na elke krachttraining" : "nog één stap op de server nodig"}>
      {status.actief ? (
        <>
          <div className="tc-actionbar" style={{ marginTop: 0 }}>
            <button className="tc-btn tc-btn-cardio" onClick={haalOp} disabled={loopt}>
              {loopt ? <Loader2 className="spin" size={14} /> : <RefreshCw size={14} />}
              {status.bezig ? "Bezig met ophalen…" : status.wacht ? "Begint zo…" : "Nu ophalen"}
            </button>
          </div>
          <p className="tc-import-help">
            Haalt je slaap, herstel en de hartslag van je krachttrainingen op; ritten en wandelingen komen via Strava binnen. Laat je
            band eerst synchroniseren met Garmin Connect. Het ophalen begint meestal binnen een minuut.
          </p>
        </>
      ) : (
        <>
          <p className="tc-import-help" style={{ marginTop: 0 }}>
            Het Garmin-script draait naast de app en moet elke minuut komen vragen of er iets te doen is. Open op de
            server <code>crontab -e</code> en zet deze regel erbij, op één regel:
          </p>
          <textarea className="tc-input tc-textarea tc-mono" readOnly aria-label="Regel voor crontab" value={CRONREGEL}
            onFocus={(e) => e.target.select()} />
          <p className="tc-import-help">Binnen een minuut of twee verschijnt hier de knop. Laat je ochtendregel gewoon staan.</p>
          <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={kijk}>
            Kijk opnieuw
          </button>
        </>
      )}
      {status.volgendeAt && status.actief && !loopt && (
        <p className="tc-import-help">Haalt om {tijd(status.volgendeAt)} vanzelf op, na je krachttraining.</p>
      )}
      {status.klaarAt && !loopt && (status.gelukt
        ? <p className="tc-import-help" role="status">Laatst opgehaald {tijd(status.klaarAt)}. {status.melding}</p>
        : <div className="tc-error" role="alert"><span>Ophalen mislukte {tijd(status.klaarAt)}: {status.melding}</span></div>)}
      {fout && <div className="tc-error" role="alert"><span>{fout}</span></div>}
    </CollapsibleCard>
  );
}
