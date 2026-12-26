import { useState } from "react";
import { Loader2, Palmtree } from "lucide-react";
import * as api from "../../api/client";
import ConfirmDeleteButton from "./ConfirmDeleteButton";
import { formatDateNL, todayStr } from "../../lib/calculations";
import { uid } from "../../lib/uiHelpers";

const REDENEN = [["vakantie", "Vakantie"], ["ziek", "Ziek"], ["blessure", "Blessure"], ["druk", "Druk"], ["anders", "Anders"]];

/** Een periode doorgeven waarin je niet traint, en de pauzes die lopen of nog komen. */
export default function PauzePaneel({ pauzes, onGewijzigd, onFout }) {
  const vandaag = todayStr();
  const [form, setForm] = useState({ van: vandaag, tot: vandaag, reden: "vakantie" });
  const [bezig, setBezig] = useState(false);
  const zichtbaar = pauzes.filter((p) => p.tot >= vandaag);

  async function doe(actie) {
    setBezig(true);
    try {
      await actie();
      await onGewijzigd();
    } catch (err) {
      onFout(err.message);
    } finally {
      setBezig(false);
    }
  }

  return (
    <section className="tc-card" aria-label="Pauze">
      <span className="tc-ex-name">Pauze doorgeven</span>
      <p className="tc-import-help">
        Trainingen in een pauze tellen niet als overgeslagen. De coach plant er niets in en bouwt daarna rustig weer op.
      </p>
      <div className="tc-form-row">
        <div>
          <label className="tc-label" htmlFor="pauze-van">Van</label>
          <input id="pauze-van" className="tc-input" type="date" value={form.van}
            onChange={(e) => setForm({ ...form, van: e.target.value, tot: form.tot < e.target.value ? e.target.value : form.tot })} />
        </div>
        <div>
          <label className="tc-label" htmlFor="pauze-tot">Tot en met</label>
          <input id="pauze-tot" className="tc-input" type="date" min={form.van} value={form.tot} onChange={(e) => setForm({ ...form, tot: e.target.value })} />
        </div>
        <div>
          <label className="tc-label" htmlFor="pauze-reden">Reden</label>
          <select id="pauze-reden" className="tc-input" value={form.reden} onChange={(e) => setForm({ ...form, reden: e.target.value })}>
            {REDENEN.map(([id, naam]) => <option key={id} value={id}>{naam}</option>)}
          </select>
        </div>
      </div>
      <div className="tc-actionbar">
        <button className="tc-btn tc-btn-event" disabled={bezig} onClick={() => doe(() => api.savePauze(`pauze-${uid()}`, form))}>
          {bezig ? <Loader2 size={15} className="spin" /> : <Palmtree size={15} />} Pauze opslaan
        </button>
      </div>
      {zichtbaar.map((p) => (
        <div className="tc-actionbar tc-indoor-rit" key={p.id}>
          <span>{pauzeTekst(p)}</span>
          {p.van < vandaag && (
            <button className="tc-btn tc-btn-ghost tc-btn-sm" disabled={bezig}
              onClick={() => doe(() => api.savePauze(p.id, { ...p, tot: gisteren(vandaag) }))}>Ik train weer</button>
          )}
          <ConfirmDeleteButton title="Pauze verwijderen" onConfirm={() => doe(() => api.deletePauze(p.id))} />
        </div>
      ))}
    </section>
  );
}

function gisteren(vandaag) {
  const d = new Date(vandaag + "T12:00:00");
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const pauzeTekst = (p) =>
  `${REDENEN.find(([id]) => id === p.reden)?.[1] || "Pauze"}: ${formatDateNL(p.van)}${p.tot !== p.van ? ` tot en met ${formatDateNL(p.tot)}` : ""}`;
