import { ChevronRight } from "lucide-react";

/**
 * Een rij gekleurde tegels met elk één getal, zoals op de startpagina.
 *
 * @param tegels  { kleur, titel, waarde, eenheid?, tekst?, onClick? }; lege plekken (false, null) vallen weg
 */
export default function CijferTegels({ tegels }) {
  return (
    <div className="tc-cijfers">
      {tegels.filter(Boolean).map((t) => {
        const Tegel = t.onClick ? "button" : "div";
        return (
          <Tegel key={t.titel} className={`tc-tile tc-tile-${t.kleur}`} onClick={t.onClick}>
            <span className="tc-tile-title">{t.titel}{t.onClick && <ChevronRight size={15} aria-hidden="true" />}</span>
            <span className="tc-tile-groot">{t.waarde}{t.eenheid && <small>{t.eenheid}</small>}</span>
            {t.tekst && <span className="tc-tile-tekst">{t.tekst}</span>}
          </Tegel>
        );
      })}
    </div>
  );
}
