/**
 * Een rij gekleurde tegels met elk één getal, zoals op de startpagina.
 *
 * @param tegels  { kleur, titel, waarde, eenheid?, tekst? }; lege plekken (false, null) vallen weg
 */
export default function CijferTegels({ tegels }) {
  return (
    <div className="tc-cijfers">
      {tegels.filter(Boolean).map((t) => (
        <div key={t.titel} className={`tc-tile tc-tile-${t.kleur}`}>
          <span className="tc-tile-title">{t.titel}</span>
          <span className="tc-tile-groot">{t.waarde}{t.eenheid && <small>{t.eenheid}</small>}</span>
          {t.tekst && <span className="tc-tile-tekst">{t.tekst}</span>}
        </div>
      ))}
    </div>
  );
}
