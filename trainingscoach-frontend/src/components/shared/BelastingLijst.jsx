import { belastingBron, krachtNaam } from "../../lib/dashboard";
import { kleurVan } from "../../lib/kleuren";
import { datumKort } from "../../lib/uiHelpers";

/** De trainingen achter de belasting van een week, met de punten van elk. */
export default function BelastingLijst({ week, onOpenSession, onOpenKracht }) {
  if (week.sessies.length === 0) return <p className="tc-import-help">Geen trainingen in deze week.</p>;
  return (
    <div className="tc-trainingen">
      {week.sessies.map((t) => (
        <div className="tc-training" key={`${t.sport}-${t.log.id}`}>
          <button className="tc-training-open" title="Bekijk de analyse" onClick={() => (t.kracht ? onOpenKracht : onOpenSession)?.(t.log.id)}>
            <strong style={{ color: kleurVan(t.sport) }}>{datumKort(t.log.date)}</strong>
            <span>
              {t.kracht ? krachtNaam(t.log.dayName) : t.log.type || t.sport}
              <small>{belastingBron(t)}</small>
            </span>
            <b className="tc-training-punten">{t.punten ?? "–"}</b>
          </button>
        </div>
      ))}
      <p className="tc-training-som"><span>Samen</span><b>{week.punten} punten</b></p>
    </div>
  );
}
