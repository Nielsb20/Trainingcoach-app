import { ACTIEF, belastingBron, duur, krachtNaam } from "../../lib/dashboard";
import { kleurVan } from "../../lib/kleuren";
import { datumKort } from "../../lib/uiHelpers";

/**
 * De trainingen achter de belasting van een week, met de punten van elk.
 * `actief` (uit useDagactiviteit) is wat je er verder deed; tikken roept onActief aan.
 */
export default function BelastingLijst({ week, actief, onActief, onOpenSession, onOpenKracht }) {
  if (week.sessies.length === 0 && !actief?.minuten) return <p className="tc-import-help">Geen trainingen in deze week.</p>;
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
      {actief?.minuten > 0 && (
        <div className="tc-training">
          <button className="tc-training-open" title="Bekijk wanneer en kies hoe zwaar het telt" onClick={onActief}>
            <strong style={{ color: kleurVan(ACTIEF) }}>{actief.dagen.length} {actief.dagen.length === 1 ? "dag" : "dagen"}</strong>
            <span>
              {ACTIEF}
              <small>{duur(actief.minuten)}, {actief.vraag ? "één of meer dagen wachten op je antwoord" : "telt voor een deel mee"}</small>
            </span>
            <b className="tc-training-punten">{actief.punten}</b>
          </button>
        </div>
      )}
      <p className="tc-training-som"><span>Samen</span><b>{week.punten} punten</b></p>
    </div>
  );
}
