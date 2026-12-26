import { useState, useRef, useEffect } from "react";
import { Plus, Trash2, X, Download, UploadCloud, Check, Loader2, Lock, Unlock, ChevronUp, ChevronDown } from "lucide-react";
import { CARDIO_TYPES, TIME_OF_DAY } from "../lib/constants";
import { WEEKDAYS, todayStr, formatDateNL, computeHrZones, computePowerZones, computePaceZones, formatPace } from "../lib/calculations";
import { uid } from "../lib/uiHelpers";
import * as api from "../api/client";
import GarminPanel from "./GarminPanel";
import SlotPanel from "./SlotPanel";
import AutomationPanel from "./AutomationPanel";
import CoachModelPanel from "./CoachModelPanel";
import CollapsibleCard from "./shared/CollapsibleCard";

export default function SchemaTab({ schema, setSchema, onRestored, onOpgehaald, goToCoach }) {
  const [pendingImport, setPendingImport] = useState(null);
  const [importFileError, setImportFileError] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [restoredFlash, setRestoredFlash] = useState(false);
  const backupFileInputRef = useRef(null);

  const [exportError, setExportError] = useState("");

  // Tempo typ je als 4:35, niet als 275 seconden. De invoer blijft dus tekst en
  // wordt pas bij het verlaten van het veld omgezet — anders vecht de parser
  // met je vingers terwijl je de dubbele punt nog moet typen.
  const [paceInput, setPaceInput] = useState(() => formatPace(schema.profile?.thresholdPaceSecPerKm) || "");
  useEffect(() => {
    setPaceInput(formatPace(schema.profile?.thresholdPaceSecPerKm) || "");
  }, [schema.profile?.thresholdPaceSecPerKm]);

  function commitPace() {
    const text = paceInput.trim();
    if (!text) {
      setSchema({ ...schema, profile: { ...schema.profile, thresholdPaceSecPerKm: null } });
      return;
    }
    const match = text.match(/^(\d{1,2})[:.,](\d{1,2})$/);
    const seconds = match
      ? Number(match[1]) * 60 + Number(match[2])
      : /^\d+$/.test(text) ? Number(text) : null;   // kaal getal = al seconden per km
    if (!seconds || seconds < 120 || seconds > 1200) {
      setPaceInput(formatPace(schema.profile?.thresholdPaceSecPerKm) || ""); // onbruikbaar: terug naar wat er stond
      return;
    }
    setSchema({ ...schema, profile: { ...schema.profile, thresholdPaceSecPerKm: seconds } });
  }

  const paceZones = schema.profile?.thresholdPaceSecPerKm
    ? computePaceZones(schema.profile.thresholdPaceSecPerKm)
    : null;

  // De server rekent de basislijn uit over de nachten die hij heeft; hier
  // alleen het verschil met wat er is ingevuld, want dat bepaalt of er iets
  // te melden valt.
  const gemetenRust = schema.profile?.restingHrGemeten || null;
  const rustVerschil =
    gemetenRust && schema.profile?.restingHr
      ? Math.abs(gemetenRust.bpm - schema.profile.restingHr)
      : null;
  // A backup nobody can see is a backup nobody trusts, so the automatic ones
  // are reported here rather than only existing on disk.
  const [autoBackups, setAutoBackups] = useState(null);

  useEffect(() => {
    api.getBackups().then(setAutoBackups).catch(() => setAutoBackups({ backups: [], laatste: null }));
  }, [restoredFlash]);

  // Pulls the backup straight from the server so it reflects what's actually
  // stored, not just whatever this browser tab happens to have in memory.
  async function exportBackup() {
    setExportError("");
    try {
      const data = await api.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `trainingscoach-backup-${todayStr()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError("Kon back-up niet ophalen: " + err.message);
    }
  }

  function handleBackupFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileError("");
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        setPendingImport(parsed);
      } catch (err) {
        setImportFileError("Kon dit bestand niet lezen als geldige back-up (ongeldig JSON).");
      }
    };
    reader.onerror = () => setImportFileError("Kon het bestand niet lezen.");
    reader.readAsText(file);
    if (backupFileInputRef.current) backupFileInputRef.current.value = "";
  }

  async function confirmRestore() {
    setRestoring(true);
    try {
      await api.importAll(pendingImport);
      await onRestored(); // re-fetch everything so the UI matches the server
      setRestoredFlash(true);
      setTimeout(() => setRestoredFlash(false), 2500);
    } catch (err) {
      setImportFileError("Herstellen mislukt: " + err.message);
    } finally {
      setRestoring(false);
      setPendingImport(null);
    }
  }

  function addDay() {
    const newDay = { id: uid(), name: `Dag ${schema.days.length + 1}`, exercises: [] };
    setSchema({ ...schema, days: [...schema.days, newDay] });
  }
  /**
   * Weekdays are toggles rather than a single dropdown: some people run the
   * same workout twice a week, and forcing one day per workout would mean
   * duplicating the whole exercise list to express that.
   */
  function toggleDayWeekday(dayId, weekday) {
    setSchema({
      ...schema,
      days: schema.days.map((d) => {
        if (d.id !== dayId) return d;
        const current = d.weekdays || [];
        return {
          ...d,
          weekdays: current.includes(weekday)
            ? current.filter((w) => w !== weekday)
            : [...current, weekday],
        };
      }),
    });
  }

  function setDayTimeOfDay(dayId, timeOfDay) {
    setSchema({
      ...schema,
      // Clicking the active option clears it — not every session has a fixed slot.
      days: schema.days.map((d) =>
        d.id === dayId ? { ...d, timeOfDay: d.timeOfDay === timeOfDay ? null : timeOfDay } : d
      ),
    });
  }

  /**
   * A locked day is an appointment made with someone else — a partner, a club,
   * the only evening that could be freed up. The coach may design what happens
   * in it, but a schema proposal never moves it.
   */
  function toggleDayLock(dayId) {
    setSchema({
      ...schema,
      days: schema.days.map((d) => (d.id === dayId ? { ...d, locked: !d.locked } : d)),
    });
  }

  function updateDayName(dayId, name) {
    setSchema({ ...schema, days: schema.days.map((d) => (d.id === dayId ? { ...d, name } : d)) });
  }
  function removeDay(dayId) {
    setSchema({ ...schema, days: schema.days.filter((d) => d.id !== dayId) });
  }
  function addExercise(dayId) {
    setSchema({
      ...schema,
      days: schema.days.map((d) =>
        d.id === dayId
          ? { ...d, exercises: [...d.exercises, { id: uid(), name: "", targetSets: 3, targetReps: 8 }] }
          : d
      ),
    });
  }
  function updateExercise(dayId, exId, patch) {
    setSchema({
      ...schema,
      days: schema.days.map((d) =>
        d.id === dayId
          ? { ...d, exercises: d.exercises.map((e) => (e.id === exId ? { ...e, ...patch } : e)) }
          : d
      ),
    });
  }
  /**
   * Verschuift een oefening een plek omhoog of omlaag.
   *
   * De volgorde werd al bewaard — bij het opslaan krijgt elke oefening zijn
   * positie in de lijst als sort_order mee — maar er was geen manier om hem
   * te veranderen. En de volgorde doet ertoe: het tabblad Kracht loggen volgt
   * hem, en de coach ziet de oefeningen in dezelfde volgorde. Je wil zwaar
   * en samengesteld vooraan, niet de oefening die je toevallig het laatst
   * hebt toegevoegd.
   *
   * Knoppen en geen slepen: slepen is op een telefoon naast het rek net zo
   * vaak mis als raak, en dit scherm bewerk je zelden.
   */
  function moveExercise(dayId, exId, richting) {
    setSchema({
      ...schema,
      days: schema.days.map((d) => {
        if (d.id !== dayId) return d;
        const index = d.exercises.findIndex((e) => e.id === exId);
        const doel = index + richting;
        if (index === -1 || doel < 0 || doel >= d.exercises.length) return d;
        const exercises = [...d.exercises];
        [exercises[index], exercises[doel]] = [exercises[doel], exercises[index]];
        return { ...d, exercises };
      }),
    });
  }

  function removeExercise(dayId, exId) {
    setSchema({
      ...schema,
      days: schema.days.map((d) => (d.id === dayId ? { ...d, exercises: d.exercises.filter((e) => e.id !== exId) } : d)),
    });
  }

  function addCardioDay() {
    const used = new Set(schema.cardioDays.map((c) => c.weekday));
    const nextWeekday = WEEKDAYS.find((w) => !used.has(w)) || WEEKDAYS[0];
    setSchema({ ...schema, cardioDays: [...schema.cardioDays, { id: uid(), weekday: nextWeekday, type: CARDIO_TYPES[0], notes: "" }] });
  }
  function updateCardioDay(id, patch) {
    setSchema({ ...schema, cardioDays: schema.cardioDays.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  }
  function removeCardioDay(id) {
    setSchema({ ...schema, cardioDays: schema.cardioDays.filter((c) => c.id !== id) });
  }

  return (
    <div>
      <h1 className="tc-title">Trainingsschema</h1>
      <p className="tc-sub">
        Je vaste weekindeling: welke trainingsdagen je hebt, met welke oefeningen. Dit is de basis
        bij het loggen van je krachttraining. Je kunt het zelf samenstellen, of de coach een
        voorstel laten doen op basis van je doelen.
      </p>

      {/* Het schemavoorstel van de coach staat nu bij Coach; hier alleen de
          weg erheen, zodat wie een schema zoekt het niet mist. */}
      {goToCoach && (
        <p className="tc-import-help" style={{ marginTop: 0 }}>
          Liever niet zelf bedenken?{" "}
          <button className="tc-link-btn" onClick={goToCoach}>Laat de coach een schema voorstellen</button>
        </p>
      )}

      <h2 className="tc-section-title">Je trainingsdagen</h2>
      <p className="tc-sub">
        De coach plant je krachttrainingen exact op de weekdagen die je hier aanvinkt — hij verzint
        er geen eigen rotatie omheen. Geef je ook een tijdstip op, dan rekent hij met de werkelijke
        hersteltijd: een avondtraining gevolgd door een ochtendrit is maar twaalf uur ertussen.
        Is een dag thuis of met een clubgenoot afgesproken, zet hem dan vast met het slotje: een
        schemavoorstel mag zo'n dag niet verplaatsen, alleen invullen.
      </p>

      {schema.days.length === 0 && (
        <div className="tc-empty">
          <p>Je hebt nog geen trainingsdagen ingesteld.</p>
          <p className="tc-empty-hint">Bijvoorbeeld: "Dag A – Push" met Bench press, Overhead press, Triceps extensions.</p>
          <button className="tc-btn tc-btn-strength" onClick={addDay}>
            <Plus size={16} /> Eerste trainingsdag toevoegen
          </button>
        </div>
      )}

      <div className="tc-daygrid">
        {schema.days.map((day) => (
          <div className="tc-card" key={day.id}>
            <div className="tc-card-head">
              <input
                className="tc-input tc-day-name"
                value={day.name}
                onChange={(e) => updateDayName(day.id, e.target.value)}
                placeholder="Naam trainingsdag"
              />
              <button
                className={"tc-icon-btn" + (day.locked ? " tc-locked" : "")}
                onClick={() => toggleDayLock(day.id)}
                title={
                  day.locked
                    ? "Vaste afspraak — de coach mag deze dag niet verplaatsen. Klik om vrij te geven."
                    : "Vastzetten: de coach bepaalt dan wél de invulling, maar niet de dag"
                }
              >
                {day.locked ? <Lock size={15} /> : <Unlock size={15} />}
              </button>
              <button className="tc-icon-btn" onClick={() => removeDay(day.id)} title="Dag verwijderen">
                <Trash2 size={15} />
              </button>
            </div>

            <div className="tc-weekday-toggles">
              {WEEKDAYS.map((w) => (
                <button
                  key={w}
                  type="button"
                  className={"tc-weekday-toggle" + ((day.weekdays || []).includes(w) ? " active" : "")}
                  onClick={() => toggleDayWeekday(day.id, w)}
                  title={`${day.name} op ${w.toLowerCase()}`}
                >
                  {w.slice(0, 2)}
                </button>
              ))}
            </div>

            <div className="tc-weekday-toggles">
              {TIME_OF_DAY.map((t) => {
                const Icon = t.icon;
                return (
                  <button key={t.id} type="button"
                    className={"tc-weekday-toggle" + (day.timeOfDay === t.id ? " active" : "")}
                    onClick={() => setDayTimeOfDay(day.id, t.id)}
                    title={`${day.name} in de ${t.label.toLowerCase()}`}>
                    <Icon size={11} /> {t.label}
                  </button>
                );
              })}
            </div>

            <div className="tc-ex-list">
              {day.exercises.map((ex, exIndex) => (
                <div className="tc-ex-row" key={ex.id}>
                  <div className="tc-ex-move">
                    <button
                      className="tc-icon-btn"
                      disabled={exIndex === 0}
                      title="Een plek omhoog"
                      aria-label={`${ex.name || "Oefening"} een plek omhoog`}
                      onClick={() => moveExercise(day.id, ex.id, -1)}
                    >
                      <ChevronUp size={13} />
                    </button>
                    <button
                      className="tc-icon-btn"
                      disabled={exIndex === day.exercises.length - 1}
                      title="Een plek omlaag"
                      aria-label={`${ex.name || "Oefening"} een plek omlaag`}
                      onClick={() => moveExercise(day.id, ex.id, 1)}
                    >
                      <ChevronDown size={13} />
                    </button>
                  </div>
                  <input
                    className="tc-input tc-ex-name-input"
                    placeholder="Oefening (bv. Squat)"
                    value={ex.name}
                    onChange={(e) => updateExercise(day.id, ex.id, { name: e.target.value })}
                  />
                  <input
                    className="tc-input tc-input-num"
                    type="number"
                    min={1}
                    value={ex.targetSets}
                    onChange={(e) => updateExercise(day.id, ex.id, { targetSets: Number(e.target.value) || 1 })}
                    title="Aantal sets"
                  />
                  <span className="tc-x">×</span>
                  <input
                    className="tc-input tc-input-num"
                    type="number"
                    min={1}
                    value={ex.targetReps}
                    onChange={(e) => updateExercise(day.id, ex.id, { targetReps: Number(e.target.value) || 1 })}
                    title="Aantal reps"
                  />
                  <button
                    className="tc-icon-btn"
                    title="Oefening verwijderen"
                    aria-label={`${ex.name || "Oefening"} verwijderen`}
                    onClick={() => removeExercise(day.id, ex.id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
            <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={() => addExercise(day.id)}>
              <Plus size={14} /> Oefening toevoegen
            </button>
          </div>
        ))}
      </div>

      {schema.days.length > 0 && (
        <button className="tc-btn tc-btn-ghost" onClick={addDay}>
          <Plus size={16} /> Trainingsdag toevoegen
        </button>
      )}

      <div className="tc-helften">
      <section>
      <h2 className="tc-section-title">Vaste cardiomomenten</h2>
      <p className="tc-sub">
        Geef aan op welke dagen je vast cardio traint. De coach gebruikt dit om per moment een concreet trainingsvoorstel te doen.
      </p>

      {schema.cardioDays.length === 0 && (
        <div className="tc-empty">
          <p>Nog geen vaste cardiomomenten ingesteld.</p>
          <button className="tc-btn tc-btn-cardio" onClick={addCardioDay}>
            <Plus size={16} /> Cardiomoment toevoegen
          </button>
        </div>
      )}

      {schema.cardioDays.length > 0 && (
        <div className="tc-cardioday-list">
          {schema.cardioDays.map((c) => (
            <div className="tc-card tc-cardioday-row" key={c.id}>
              <select className="tc-input" value={c.weekday} onChange={(e) => updateCardioDay(c.id, { weekday: e.target.value })}>
                {WEEKDAYS.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
              <select className="tc-input" value={c.type} onChange={(e) => updateCardioDay(c.id, { type: e.target.value })}>
                {CARDIO_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select className="tc-input" value={c.timeOfDay || ""}
                onChange={(e) => updateCardioDay(c.id, { timeOfDay: e.target.value || null })}>
                <option value="">tijdstip…</option>
                {TIME_OF_DAY.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
              <input
                className="tc-input"
                placeholder="Notities (bv. duurloop, intervallen, doelafstand)"
                value={c.notes}
                onChange={(e) => updateCardioDay(c.id, { notes: e.target.value })}
              />
              <button
                className={"tc-icon-btn" + (c.locked ? " tc-locked" : "")}
                onClick={() => updateCardioDay(c.id, { locked: !c.locked })}
                title={
                  c.locked
                    ? "Vaste afspraak — de coach mag dit moment niet verplaatsen. Klik om vrij te geven."
                    : "Vastzetten: de coach vult dit moment in, maar verzet het niet"
                }
              >
                {c.locked ? <Lock size={15} /> : <Unlock size={15} />}
              </button>
              <button className="tc-icon-btn" onClick={() => removeCardioDay(c.id)}><Trash2 size={15} /></button>
            </div>
          ))}
          <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={addCardioDay}>
            <Plus size={14} /> Cardiomoment toevoegen
          </button>
        </div>
      )}

      </section>

      <section>
      <h2 className="tc-section-title">Persoonlijk profiel</h2>
      {/* Standaard dicht: dit stel je één keer in, maar de twee zonetabellen
          eronder vullen wel een half scherm. De waarden staan in de kop, dus
          controleren kan zonder open te klappen. */}
      <CollapsibleCard
        id="schema-profiel"
        title="Hartslag, rusthartslag en FTP"
        subtitle={[
          schema.profile?.maxHr ? `max ${schema.profile.maxHr}` : null,
          schema.profile?.restingHr ? `rust ${schema.profile.restingHr}` : null,
          schema.profile?.ftp ? `FTP ${schema.profile.ftp} W` : null,
        ].filter(Boolean).join(" · ") || "nog niet ingevuld"}
      >
        <p className="tc-import-help" style={{ marginTop: 0 }}>
          Met je max. hartslag (en optioneel je rusthartslag, voor een preciezere berekening) kan de
          coach hartslagwaarden interpreteren als zones in plaats van kale bpm-cijfers. Meet je je
          nachten (Garmin), dan staat de gemeten rusthartslag eronder — die loopt mee met je vorm,
          het ingetikte getal niet.
        </p>
        <div className="tc-form-row">
          <div>
            <label className="tc-label">Max. hartslag (bpm)</label>
            <input
              className="tc-input tc-mono"
              type="number"
              value={schema.profile?.maxHr ?? ""}
              onChange={(e) => setSchema({ ...schema, profile: { ...schema.profile, maxHr: e.target.value ? Number(e.target.value) : null } })}
              placeholder="bv. 185"
            />
          </div>
          <div>
            <label className="tc-label">Rust-hartslag (optioneel)</label>
            <input
              className="tc-input tc-mono"
              type="number"
              value={schema.profile?.restingHr ?? ""}
              onChange={(e) => setSchema({ ...schema, profile: { ...schema.profile, restingHr: e.target.value ? Number(e.target.value) : null } })}
              placeholder="bv. 52"
            />
          </div>
        </div>
        {gemetenRust && (
          <div className="tc-inline-note" style={{ marginTop: 8 }}>
            <p style={{ margin: 0 }}>
              {gemetenRust.bron === "slaap" ? "Gemeten tijdens je slaap" : "Gemeten dagwaarde van je horloge"}:{" "}
              <strong className="tc-mono">{gemetenRust.bpm} bpm</strong>{" "}
              (mediaan over {gemetenRust.nachten} {gemetenRust.bron === "slaap" ? "nachten" : "dagen"} in de
              laatste {gemetenRust.vensterDagen} dagen, laagste {gemetenRust.laagste},
              hoogste {gemetenRust.hoogste}).
            </p>
            {gemetenRust.bron !== "slaap" && (
              <p style={{ margin: "6px 0 0" }}>
                Dit is de rusthartslag die je horloge over het hele etmaal bepaalt, en die kan 's avonds
                nog zakken. Zodra er genoeg nachten met een echte nachthartslag zijn
                ({gemetenRust.nachtmetingen} tot nu toe) stapt de basislijn daar vanzelf op over.
              </p>
            )}
            {rustVerschil === null ? (
              <p style={{ margin: "6px 0 0" }}>
                Je hebt hier nog niets ingevuld. Neem je de meting over, dan rekenen de zones hieronder
                met je werkelijke hartslagreserve in plaats van alleen met je max.
              </p>
            ) : rustVerschil >= 4 ? (
              <p style={{ margin: "6px 0 0" }}>
                Dat is {rustVerschil} slagen {gemetenRust.bpm < schema.profile.restingHr ? "lager" : "hoger"} dan
                wat hier staat. De zones schuiven daardoor ongeveer {Math.round(rustVerschil * 0.3)} bpm op
                rond zone 3–4; genoeg om een duurrit net in de verkeerde zone te laten vallen.
              </p>
            ) : (
              <p style={{ margin: "6px 0 0" }}>Dat komt overeen met wat je hebt ingevuld — niets te doen.</p>
            )}
            {gemetenRust.bpm !== schema.profile?.restingHr && (
              <button
                type="button"
                className="tc-btn tc-btn-ghost tc-btn-sm"
                style={{ marginTop: 8 }}
                onClick={() => setSchema({ ...schema, profile: { ...schema.profile, restingHr: gemetenRust.bpm } })}
              >
                Meting overnemen ({gemetenRust.bpm} bpm)
              </button>
            )}
          </div>
        )}
        {schema.profile?.maxHr && (
          <table className="tc-table" style={{ marginTop: 12 }}>
            <thead><tr><th>Zone</th><th>Naam</th><th>Bereik (bpm)</th></tr></thead>
            <tbody>
              {computeHrZones(schema.profile.maxHr, schema.profile.restingHr).map((z) => (
                <tr key={z.zone}>
                  <td className="tc-mono">Zone {z.zone}</td>
                  <td>{z.naam}</td>
                  <td className="tc-mono">{z.vanBpm}–{z.totBpm}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="tc-form-row" style={{ marginTop: 16 }}>
          <div>
            <label className="tc-label">FTP / drempelvermogen (watt)</label>
            <input
              className="tc-input tc-mono"
              type="number"
              value={schema.profile?.ftp ?? ""}
              onChange={(e) => setSchema({ ...schema, profile: { ...schema.profile, ftp: e.target.value ? Number(e.target.value) : null } })}
              placeholder="bv. 250"
            />
          </div>
        </div>
        <p className="tc-import-help" style={{ marginTop: 4 }}>
          FTP (Functional Threshold Power) is het vermogen dat je ongeveer een uur kunt volhouden. Dit voedt de vermogenszones hieronder én de TSS/CTL/ATL-belastingberekening (zie Geschiedenis-tab) — dat zijn dezelfde formules die tools als TrainingPeaks gebruiken, puur wiskundig, niet door de AI geschat.
        </p>
        {schema.profile?.ftp && (
          <table className="tc-table" style={{ marginTop: 12 }}>
            <thead><tr><th>Zone</th><th>Naam</th><th>Bereik (watt)</th></tr></thead>
            <tbody>
              {computePowerZones(schema.profile.ftp).map((z) => (
                <tr key={z.zone}>
                  <td className="tc-mono">Zone {z.zone}</td>
                  <td>{z.naam}</td>
                  <td className="tc-mono">{z.vanW}{z.totW ? `–${z.totW}` : "+"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* Hardlopen had geen eigen maatstaf en viel terug op de
            hartslagschatting. Drempeltempo is voor een hardloper wat FTP voor
            een wielrenner is. */}
        <div className="tc-form-row" style={{ marginTop: 16 }}>
          <div>
            <label className="tc-label">Drempeltempo hardlopen (min:sec per km)</label>
            <input
              className="tc-input tc-mono"
              type="text"
              inputMode="numeric"
              value={paceInput}
              onChange={(e) => setPaceInput(e.target.value)}
              onBlur={commitPace}
              placeholder="bv. 4:35"
            />
          </div>
        </div>
        <p className="tc-import-help" style={{ marginTop: 4 }}>
          Het tempo dat je ongeveer een uur kunt volhouden — de hardloopequivalent van FTP. Hiermee
          worden je hardloopsessies op tempo beoordeeld in plaats van op een hartslagschatting, en
          krijg je de tempozones hieronder. Weet je het niet precies: je tempo over een 10 km-wedstrijd
          zit er dicht bij.
        </p>
        {paceZones && (
          <table className="tc-table" style={{ marginTop: 12 }}>
            <thead><tr><th>Zone</th><th>Naam</th><th>Tempo (per km)</th></tr></thead>
            <tbody>
              {paceZones.map((z) => (
                <tr key={z.zone}>
                  <td className="tc-mono">Zone {z.zone}</td>
                  <td>{z.naam}</td>
                  {/* Zone 1 heeft geen traagheidsgrens: alles langzamer dan het
                      snelle eind telt als herstel. */}
                  <td className="tc-mono">{z.van ? `${z.tot}–${z.van}` : `langzamer dan ${z.tot}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CollapsibleCard>

      </section>

      <section>
      <h2 className="tc-section-title">Coach</h2>
      <CoachModelPanel />
      <AutomationPanel />

      </section>

      <section>
      <h2 className="tc-section-title">Garmin</h2>
      <GarminPanel onOpgehaald={onOpgehaald} />
      </section>

      <section>
      <h2 className="tc-section-title">Beveiliging</h2>
      <SlotPanel />
      </section>

      <section>
      <h2 className="tc-section-title">Back-up</h2>
      <p className="tc-sub">
        De server maakt elke nacht automatisch een kopie. Hieronder kun je daarnaast zelf een bestand
        downloaden — handig om buiten de Pi te bewaren, want een SD-kaart die stukgaat neemt ook de
        automatische kopieën mee.
      </p>
      {/* Wanneer de laatste kopie is gemaakt stond in een eigen kaart hierboven.
          Dat is de enige regel die je regelmatig wilt zien, dus die staat nu in
          de kop: een back-up die je niet kunt controleren vertrouwt niemand,
          maar een hele kaart is er te veel eer voor. */}
      <CollapsibleCard
        id="schema-backup"
        title="Back-ups"
        className="tc-backup-card"
        subtitle={
          autoBackups
            ? autoBackups.laatste
              ? `laatste automatische kopie: ${formatDateNL(autoBackups.laatste.date)}`
              : "nog geen automatische kopie"
            : null
        }
        badge={
          autoBackups && !autoBackups.laatste
            ? <span className="tc-hint-badge tc-badge-warning">nog geen kopie</span>
            : null
        }
      >
        {autoBackups && autoBackups.backups.length > 0 && (
          <p className="tc-import-help" style={{ marginTop: 0 }}>
            {`${autoBackups.backups.length} kopie${autoBackups.backups.length === 1 ? "" : "\u00ebn"} bewaard op de server (maximaal ${autoBackups.bewaartermijnDagen} dagen), laatste ${formatDateNL(autoBackups.laatste.date)} \u00b7 ${Math.round(autoBackups.laatste.bytes / 1024)} KB. De bestanden staan in data/backups/.`}
          </p>
        )}
        {autoBackups && autoBackups.backups.length === 0 && (
          <p className="tc-import-help" style={{ marginTop: 0 }}>
            De eerste kopie wordt vannacht gemaakt. Draait de server al langer, controleer dan of
            data/backups/ beschrijfbaar is.
          </p>
        )}
        <div className="tc-backup-row">
          <button className="tc-btn tc-btn-ghost" onClick={exportBackup}>
            <Download size={16} /> Exporteer alles (JSON)
          </button>
          {exportError && <span className="tc-gpxbatch-error">{exportError}</span>}
          <label className="tc-btn tc-btn-ghost tc-file-btn">
            <UploadCloud size={16} /> Herstel vanuit back-up
            <input ref={backupFileInputRef} type="file" accept=".json" onChange={handleBackupFile} style={{ display: "none" }} />
          </label>
          {restoredFlash && <span className="tc-saved-flash">Hersteld ✓</span>}
        </div>
        {importFileError && <div className="tc-error"><span>{importFileError}</span></div>}
        {pendingImport && (
          <div className="tc-backup-confirm">
            <p>
              Dit overschrijft je huidige gegevens met de back-up: {(pendingImport.schema?.days || []).length} trainingsdagen,{" "}
              {(pendingImport.workoutLogs || []).length} krachtlogs, {(pendingImport.cardioLogs || []).length} cardiologs,{" "}
              {(pendingImport.events || []).length} evenementen{pendingImport.tabellen ? `, ${(pendingImport.tabellen.planned_sessions || []).length} geplande trainingen` : ""}.
              Wat er nu staat wordt eerst apart bewaard op de server. Weet je het zeker?
            </p>
            <div className="tc-actionbar">
              <button className="tc-btn tc-btn-strength" onClick={confirmRestore} disabled={restoring}>
                {restoring ? <Loader2 className="spin" size={15} /> : <Check size={15} />} Ja, herstellen
              </button>
              <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={() => setPendingImport(null)}>Annuleren</button>
            </div>
          </div>
        )}
      </CollapsibleCard>
      </section>
      </div>
    </div>
  );
}
