import { BEGRIPPEN } from "../../lib/begrippen";

/** Uitklapbare uitleg van de woorden op dit scherm; dicht neemt hij één regel in. */
export default function Uitleg({ titel = "Wat betekenen deze cijfers?", begrippen, children }) {
  return (
    <details className="tc-import-help tc-uitleg">
      <summary>{titel}</summary>
      <dl>
        {begrippen.map((id) => (
          <div key={id}>
            <dt>{BEGRIPPEN[id][0]}</dt>
            <dd>{BEGRIPPEN[id][1]}</dd>
          </div>
        ))}
      </dl>
      {children}
    </details>
  );
}
