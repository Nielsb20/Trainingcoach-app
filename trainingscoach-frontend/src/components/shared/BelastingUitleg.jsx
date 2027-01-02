/**
 * Wat "belasting" is, op elk scherm in dezelfde woorden. De volgorde van de
 * rijen is die van computeSessionTSS: de eerste meting die er is telt.
 */
export default function BelastingUitleg({ children }) {
  return (
    <details className="tc-import-help tc-uitleg">
      <summary>Wat is belasting, en hoe wordt het berekend?</summary>
      <p>
        Belasting zegt hoeveel een training of een drukke dag van je vraagt, in één getal: hoe lang én hoe zwaar. Een uur zo hard als je
        een uur kunt volhouden is 100 punten. Zo kun je fietsen, wandelen en kracht bij elkaar optellen.
      </p>
      <table className="tc-table tc-table-smal">
        <thead><tr><th>Training</th><th>Berekening</th><th>Voorbeeld</th></tr></thead>
        <tbody>
          <tr><td>Kracht</td><td>uren × RPE × 10</td><td>30 min op RPE 6 is 30</td></tr>
          <tr><td>Cardio met vermogen</td><td>uren × (vermogen ÷ FTP)² × 100</td><td>1 uur op 70% van je FTP is 49</td></tr>
          <tr><td>Cardio met hartslag</td><td>hetzelfde, met je hartslag boven rust tegenover die bij je drempel</td><td>1 uur op de helft daarvan is 25</td></tr>
          <tr><td>Wandelen zonder hartslag</td><td>zoals cardio met hartslag, met de dagmeting van Garmin of anders de middelste hartslag van je eigen wandelingen</td><td>1 uur op de helft daarvan is 25</td></tr>
          <tr><td>Cardio zonder meting</td><td>uren × RPE × 10; ook voor wandelen als er geen hartslag te schatten is</td><td>1 uur op RPE 3 is 30</td></tr>
          <tr><td>Actief overdag</td><td>zoals cardio met hartslag, en daarvan de helft; per dag kun je een kwart, driekwart of niets kiezen</td><td>1 uur is meestal 10 tot 15</td></tr>
        </tbody>
      </table>
      <p>
        Bij hardlopen telt je tempo, als je een drempeltempo hebt ingevuld. Vermogen is het nauwkeurigst; hartslag en
        RPE zijn schattingen. Heb je geen vermogensmeter, dan schat Strava je vermogen; dan telt je hartslag, als die
        er is. Vergelijk het getal daarom vooral met je eigen normaal.
      </p>
      {children}
    </details>
  );
}
