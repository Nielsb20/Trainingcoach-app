import { duur, getal } from "../../lib/dashboard";
import { kleurVan } from "../../lib/kleuren";

/** Een stuk van de ring, van `a` tot `b` als deel van de hele cirkel, met de klok mee vanaf boven. */
function ringBoog(a, b) {
  const punt = (d) => `${50 + 40 * Math.sin(2 * Math.PI * d)} ${50 - 40 * Math.cos(2 * Math.PI * d)}`;
  return `M${punt(a)}A40 40 0 ${b - a > 0.5 ? 1 : 0} 1 ${punt(b)}`;
}

/**
 * Trainingen per sport als ring met een lijst ernaast; `sporten` komt uit perSport.
 * Elke sport in zijn eigen maat: kilometers, of bij kracht wat je in totaal tilde.
 * Een sport roept onOpen aan met zijn naam, het midden van de ring met null (alles).
 */
export default function SportRing({ sporten, onOpen }) {
  const totaal = sporten.reduce((s, x) => s + x.aantal, 0);
  let begin = 0;
  return (
    <div className="tc-sport">
      <div className="tc-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="11" />
          {/* Met de muis; de lijst ernaast heeft dezelfde knoppen voor toetsenbord en schermlezer. */}
          {sporten.map((s) => {
            const deel = s.aantal / totaal;
            const stijl = { className: "tc-ring-deel", fill: "none", stroke: kleurVan(s.sport), strokeWidth: 11, onClick: () => onOpen(s.sport) };
            // Een boog van een hele cirkel begint en eindigt op hetzelfde punt en tekent dus niets.
            const stuk = sporten.length === 1
              ? <circle key={s.sport} cx="50" cy="50" r="40" {...stijl} />
              : <path key={s.sport} d={ringBoog(begin, begin + deel - 0.0064)} {...stijl} />;
            begin += deel;
            return stuk;
          })}
        </svg>
        <button className="tc-ring-midden" title="Bekijk alle trainingen" disabled={!totaal} onClick={() => onOpen(null)}>
          <strong>{totaal}</strong>{totaal === 1 ? "training" : "trainingen"}
        </button>
      </div>
      <ul className="tc-sportlijst">
        {sporten.map((s) => (
          <li key={s.sport}>
            <button className="tc-sportknop" style={{ borderColor: kleurVan(s.sport) }} onClick={() => onOpen(s.sport)}>
              <span>{s.sport}</span><strong>{s.aantal}×</strong>
              <small>
                {[s.minuten !== null && duur(s.minuten), s.km > 0 && `${getal(s.km, 1)} km`, s.kg > 0 && `${getal(s.kg)} kg getild`,
                  s.zonderTijd > 0 && `${s.zonderTijd}× zonder tijd`].filter(Boolean).join(" · ")}
              </small>
            </button>
          </li>
        ))}
        {totaal === 0 && <li>Nog geen trainingen in deze periode.</li>}
      </ul>
    </div>
  );
}
