import { useState, useEffect, useMemo } from "react";
import { Check, X, Clock, Plus, Trash2, Loader2, Lock, Unlock, ArrowRight, Dumbbell, Activity, ChevronLeft, ChevronRight, CalendarPlus, Flag, CalendarClock, Trophy, Moon, MoreVertical, FileDown, SkipForward, RotateCcw, Palmtree } from "lucide-react";
import * as api from "../api/client";
import CollapsibleCard from "./shared/CollapsibleCard";
import CijferTegels from "./shared/CijferTegels";
import WorkoutFilePanel from "./shared/WorkoutFilePanel";
import PauzePaneel from "./shared/PauzePaneel";
import VormVooruit from "./shared/VormVooruit";
import { krachtNaam } from "../lib/dashboard";
import { WeekKop, BlokplanKnop, maandagVan } from "./shared/Blokplan";
import { CARDIO_TYPES } from "../lib/constants";
import { todayStr, formatDateNL, weekdayNameForDate, subTypeLabel, surfaceLabel } from "../lib/calculations";
import { gewichtTekst, metTeken } from "../lib/uiHelpers";
import Uitleg from "./shared/Uitleg";

/**
 * Interactive week planner.
 *
 * Coach suggestions arrive as *proposals* rather than commitments, so a second
 * opinion doesn't silently stack a duplicate week on top of the first. You
 * review them here, keep what fits, and conflicts with sessions you already
 * committed to are called out rather than resolved behind your back.
 */
/** Een dag waarop niets staat: geen plan, geen voorstel, geen kracht, geen evenement. */
// Op een breed scherm staan de twee weken naast elkaar.
const DAGEN_PER_KOLOM = 7;

const isRustdag = (day) =>
  day.committed.length === 0 && day.proposed.length === 0 && day.strength.length === 0 && day.events.length === 0 &&
  day.extra.length === 0 &&
  (day.schets || []).length === 0;

const naamVan = (p) => (p.discipline === "kracht" ? krachtNaam(p.type) : p.type);
const kortDatum = (iso) => formatDateNL(iso).replace(/ \d{4}$/, "");

/** De naam van een week, gezien vanaf nu. */
function weekNaam(maandag) {
  const dagen = Math.round((new Date(maandag) - new Date(maandagVan(todayStr()))) / 86400000);
  return { "-7": "Vorige week", 0: "Deze week", 7: "Volgende week" }[dagen] || `Week van ${kortDatum(maandag)}`;
}

/** Of de twee weken naast elkaar staan; dezelfde grens als in styles.css. */
function useTweeWeken() {
  const vraag = useMemo(() => window.matchMedia?.("(min-width: 1101px)"), []);
  const [breed, setBreed] = useState(!!vraag?.matches);
  useEffect(() => {
    if (!vraag) return undefined;
    const bij = () => setBreed(vraag.matches);
    vraag.addEventListener("change", bij);
    return () => vraag.removeEventListener("change", bij);
  }, [vraag]);
  return breed;
}

const formatDuration = (min) => {
  if (!min) return "";
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h > 0 ? `${h}u ${m}m` : `${m}m`;
};

export default function PlannerTab({ onOpenSession, onOpenKracht, onStartTrainer }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [fillMessage, setFillMessage] = useState("");
  const [movingId, setMovingId] = useState(null);
  // Per sessie stonden er vijf knoppen naast elkaar (gedaan, overslaan,
  // verplaatsen, vastzetten, verwijderen) plus een blok voor het
  // trainingsbestand. Nu is afvinken de enige knop in beeld en staat de rest
  // achter het menu: dat zijn de handelingen die je zelden doet.
  const [menuId, setMenuId] = useState(null);
  const [fileId, setFileId] = useState(null);
  // Offset in 2-week blocks from this week. The coach happily plans three weeks
  // out, so a fixed window would hide part of its own advice.
  const [blockOffset, setBlockOffset] = useState(0);
  // Reeksen rustdagen staan samengevat; één klik zet ze weer los uit elkaar.
  const [rustUitgeklapt, setRustUitgeklapt] = useState(false);
  // Naast elkaar hoort maandag tegenover maandag te staan. Dan krijgt elke dag
  // zijn eigen regel en valt er niets samen te vatten.
  const tweeWeken = useTweeWeken();
  const rustLos = rustUitgeklapt || tweeWeken;
  // Op een breed scherm staat een training op één regel; deze staat open.
  const [openId, setOpenId] = useState(null);
  // De lange lijn van de coach; elke week ervan staat als kop in de lijst.
  const [blokplan, setBlokplan] = useState(null);
  const [vooruit, setVooruit] = useState(null);
  const [toonPauze, setToonPauze] = useState(false);

  const DAYS_PER_BLOCK = 14;
  const rangeStart = useMemo(() => {
    // Vanaf maandag en niet vanaf vandaag: anders verdwijnt wat je eerder deze
    // week deed uit beeld, precies als je vanaf "Ritme van deze week" doorklikt.
    const d = new Date(maandagVan(todayStr()) + "T00:00:00");
    d.setDate(d.getDate() + blockOffset * DAYS_PER_BLOCK);
    return d;
  }, [blockOffset]);
  const rangeEnd = useMemo(() => {
    const d = new Date(rangeStart);
    d.setDate(d.getDate() + DAYS_PER_BLOCK - 1);
    return d;
  }, [rangeStart]);
  const isoOf = (d) => {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  async function load() {
    try {
      setData(await api.getPlannedRange(isoOf(rangeStart), isoOf(rangeEnd)));
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
    // Hangt af van de planning, dus na elke wijziging opnieuw. Lukt het niet,
    // dan staat de planning er gewoon zonder.
    api.getVormVooruit().then(setVooruit, () => setVooruit(null));
  }

  useEffect(() => { setLoading(true); load(); }, [blockOffset]);

  async function laadBlokplan() {
    try {
      setBlokplan(await api.getBlokplan());
    } catch {
      setBlokplan(null); // zonder blokplan werkt de planning gewoon zoals altijd
    }
  }
  useEffect(() => { laadBlokplan(); }, []);
  const blokWeken = useMemo(
    () => new Map((blokplan?.weken || []).map((w) => [w.weekVan, w])),
    [blokplan]
  );

  async function act(fn) {
    setBusy(true);
    try {
      await fn();
      await load();
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Ook bij een gemiste training: inhalen op een andere dag, met alles wat erin stond.
  const verplaatsKnop = (p) => (
    <button role="menuitem" onClick={() => { setMenuId(null); setMovingId(p.id); }}>
      <CalendarClock size={15} /> Verplaatsen
    </button>
  );

  const plans = data?.plans || [];
  const strengthSessions = data?.krachttrainingen || [];
  const extraCardio = data?.extraCardio || [];
  const events = data?.evenementen || [];
  const proposals = plans.filter((p) => p.status === "voorgesteld");
  // Trainingen die zijn blijven staan uit advies dat je inmiddels vervangen
  // hebt. Ze staan gewoon in de planning; dit is de plek om ze in één keer op
  // te ruimen zonder er per dag naartoe te scrollen.
  const stale = plans.filter((p) => p.verouderd);
  const committed = plans.filter((p) => p.status !== "voorgesteld" && p.status !== "afgewezen");

  // This week and the next, so "what's coming" is always visible even on a
  // Sunday evening when this week is done.
  const days = useMemo(() => {
    const out = [];
    for (let i = 0; i < DAYS_PER_BLOCK; i++) {
      const d = new Date(rangeStart);
      d.setDate(d.getDate() + i);
      const iso = isoOf(d);
      out.push({
        date: iso,
        weekday: weekdayNameForDate(iso),
        isToday: iso === todayStr(),
        committed: committed.filter((p) => p.date === iso),
        proposed: proposals.filter((p) => p.date === iso),
        strength: strengthSessions.filter((s) => s.date === iso),
        extra: extraCardio.filter((c) => c.date === iso),
        events: events.filter((e) => e.date === iso),
      });
    }
    // Verder vooruit dan de concrete voorstellen staat alleen het blokplan.
    // Wat dat voor een dag in petto heeft komt er als schets bij, maar alleen
    // waar nog niets echts staat van dezelfde discipline: zodra de wekelijkse
    // planning de dag invult, neemt die het over.
    const vandaag = todayStr();
    for (const day of out) {
      const week = blokWeken.get(maandagVan(day.date));
      const echt = [...day.committed, ...day.proposed].map((p) => (p.discipline === "kracht" ? "kracht" : "cardio"));
      if (day.strength.length > 0) echt.push("kracht");
      day.schets = day.date < vandaag || !week
        ? []
        : (week.dagen || []).filter((d) => d.datum === day.date && !echt.includes(d.discipline));
    }
    return out;
  }, [committed, proposals, strengthSessions, extraCardio, events, rangeStart, blokWeken]);

  /**
   * Waar zitten de aaneengesloten rustdagen?
   *
   * De uitkomst staat op de eerste dag van elke reeks van twee of meer; de
   * dagen erna komen er niet in voor en worden bij het tekenen overgeslagen.
   * Eén losse rustdag blijft een gewone regel — die hoort bij het ritme van
   * de week en kost geen ruimte die iets anders nodig heeft.
   */
  const { rustReeksen, rustVerborgen } = useMemo(() => {
    const reeksen = new Map();
    const verborgen = new Set();
    let i = 0;
    while (i < days.length) {
      if (!isRustdag(days[i])) { i += 1; continue; }
      let eind = i;
      // Met een blokplan breekt een reeks op maandag, anders verdwijnt de kop
      // van die week in de samengevatte rustdagen.
      // En hij breekt halverwege, want daar begint de tweede kolom.
      const grens = (j) => j === DAGEN_PER_KOLOM || (blokWeken.size > 0 && days[j].weekday === "Maandag");
      while (eind + 1 < days.length && isRustdag(days[eind + 1]) && !grens(eind + 1)) eind += 1;
      const lengte = eind - i + 1;
      if (lengte >= 2) {
        reeksen.set(days[i].date, { lengte, eind: days[eind].date });
        for (let j = i + 1; j <= eind; j += 1) verborgen.add(days[j].date);
      }
      i = eind + 1;
    }
    return { rustReeksen: reeksen, rustVerborgen: verborgen };
  }, [days, blokWeken]);

  if (loading) {
    return (
      <div className="tc-import-help" style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Loader2 className="spin" size={15} /> Laden…
      </div>
    );
  }

  // Show the next event even when it falls outside the visible fortnight —
  // that's exactly when it's easy to forget it's coming.
  const pauzes = data?.pauzes || [];
  const vormOpDag = new Map((vooruit?.dagen || []).slice(1).map((d) => [d.date, d.vorm]));
  const upcomingEvent = data?.volgendEvenement || null;
  const changes = proposals.filter((p) => p.replacesId);
  const additions = proposals.filter((p) => !p.replacesId);

  return (
    <div className="tc-planner-pagina">
      <h1 className="tc-title">Planning <em>{blockOffset === 0 ? "deze en volgende week" : `vanaf ${formatDateNL(isoOf(rangeStart))}`}</em></h1>
      <p className="tc-sub tc-hide-narrow">
        Uitgevoerde sessies worden vanzelf afgevinkt zodra ze binnenkomen.
      </p>

      {error && <div className="tc-error"><span>{error}</span></div>}

      {upcomingEvent && (
        <div className="tc-chiprow" style={{ marginBottom: 10 }}>
          <span className={"tc-hint-badge " + (upcomingEvent.daysUntil <= 14 ? "tc-badge-warning" : "tc-badge-event")}>
            <Flag size={12} style={{ verticalAlign: "middle" }} /> {upcomingEvent.name} over {upcomingEvent.daysUntil} dagen
            {upcomingEvent.daysUntil <= 14 ? " — tijd om af te bouwen" : ""}
          </span>
        </div>
      )}

      <div className="tc-planner-nav">
        <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={() => setBlockOffset(blockOffset - 1)} aria-label="Vorige twee weken">
          <ChevronLeft size={14} /> <span className="tc-hide-narrow">Vorige</span>
        </button>
        <span className="tc-planner-range">
          {formatDateNL(isoOf(rangeStart))} — {formatDateNL(isoOf(rangeEnd))}
          {blockOffset !== 0 && (
            <button className="tc-btn tc-btn-ghost tc-btn-sm" style={{ marginLeft: 10 }}
              onClick={() => setBlockOffset(0)}>naar vandaag</button>
          )}
        </span>
        <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={() => setBlockOffset(blockOffset + 1)} aria-label="Volgende twee weken">
          <span className="tc-hide-narrow">Volgende</span> <ChevronRight size={14} />
        </button>
      </div>

      {stale.length > 0 && (
        <div className="tc-card" style={{ borderColor: "var(--alarm)" }}>
          <div className="tc-card-head">
            <span className="tc-ex-name">Restanten van een eerder advies</span>
            <span className="tc-hint-badge tc-badge-warning">{stale.length}</span>
          </div>
          <p className="tc-import-help">
            {stale.length === 1 ? "Deze training staat" : "Deze trainingen staan"} nog in je planning,
            maar {stale.length === 1 ? "komt" : "komen"} uit een advies dat je inmiddels hebt vervangen:{" "}
            {stale.map((p) => `${p.weekday || formatDateNL(p.date)} — ${naamVan(p)}`).join(", ")}. Er is niets
            automatisch verwijderd; je bepaalt zelf wat ermee gebeurt.
          </p>
          <div className="tc-actionbar">
            <button className="tc-btn tc-btn-ghost tc-btn-sm" disabled={busy}
              onClick={() => act(() => api.cleanupStalePlanned())}>
              <Trash2 size={13} /> Allemaal verwijderen
            </button>
            <button className="tc-btn tc-btn-ghost tc-btn-sm" disabled={busy}
              onClick={() => act(async () => { for (const p of stale) await api.keepPlannedSession(p.id); })}>
              Allemaal laten staan
            </button>
          </div>
        </div>
      )}

      {proposals.length > 0 && (
        <CollapsibleCard
          id="planner-voorstellen"
          title="Voorstellen van de coach"
          defaultOpen
          className="tc-tile-paars"
          badge={
            <>
              <span className="tc-hint-badge tc-badge-cardio">
                {additions.length} nieuw{changes.length > 0 ? `, ${changes.length} wijziging(en)` : ""}
              </span>
              {proposals.some((p) => p.discipline === "kracht") && (
                <span className="tc-hint-badge tc-badge-strength" style={{ marginLeft: 6 }}>
                  incl. {proposals.filter((p) => p.discipline === "kracht").length} krachttraining(en)
                </span>
              )}
            </>
          }
        >
          <p className="tc-import-help">
            Je planning verandert pas als je iets accepteert. Doe je niets, dan blijft alles zoals het
            was. Wijzigingen laten zien wat er zou veranderen, zodat je kunt beoordelen of je het
            ermee eens bent.
          </p>
          <div className="tc-actionbar">
            <button className="tc-btn tc-btn-cardio" disabled={busy}
              onClick={() => act(() => api.acceptAllProposals())}>
              <Check size={15} /> Alles accepteren
            </button>
            <button className="tc-btn tc-btn-ghost tc-btn-sm" disabled={busy}
              onClick={() => act(async () => { for (const p of proposals) await api.declineProposal(p.id, null); })}>
              Alles afwijzen
            </button>
          </div>
        </CollapsibleCard>
      )}

      <div className="tc-actionbar tc-planner-knoppen">
        <button className="tc-btn tc-btn-ghost tc-btn-sm" disabled={busy}
          onClick={() => act(async () => {
            const r = await api.fillPlanFromSchema(blockOffset === 0 ? todayStr() : isoOf(rangeStart), isoOf(rangeEnd));
            const parts = [];
            if (r.aangemaakt > 0) parts.push(`${r.aangemaakt} sessies toegevoegd (${r.kracht} kracht, ${r.cardio} cardio)`);
            if (r.bijgewerkt > 0) parts.push(`${r.bijgewerkt} omschrijving(en) bijgewerkt met je oefeningen`);
            setFillMessage(parts.length ? parts.join(" — ") + "." : "Deze periode was al gevuld — er is niets veranderd.");
          })}>
          <CalendarPlus size={14} /> <span>Vul aan<span className="tc-hide-narrow"> vanuit mijn schema</span></span>
        </button>
        <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={() => setShowAdd(!showAdd)}>
          <Plus size={14} /> <span>Zelf<span className="tc-hide-narrow"> een training</span> inplannen</span>
        </button>
        <button className="tc-btn tc-btn-ghost tc-btn-sm" aria-expanded={toonPauze} onClick={() => setToonPauze(!toonPauze)}>
          <Palmtree size={14} /> Pauze
        </button>
        <BlokplanKnop heeftPlan={!!blokplan} onFout={setError}
          onKlaar={async () => { await laadBlokplan(); await load(); }} />
      </div>
      {blokplan?.doel && <p className="tc-import-help" style={{ marginTop: -8 }}><strong>Doel van dit blok:</strong> {blokplan.doel}</p>}
      {fillMessage && <p className="tc-import-help" style={{ marginTop: -8 }}>{fillMessage}</p>}

      {showAdd && <AddSessionForm onAdded={() => { setShowAdd(false); load(); }} onError={setError} />}

      {toonPauze && <PauzePaneel pauzes={pauzes} onGewijzigd={load} onFout={setError} />}

      {vooruit && (
        <CollapsibleCard id="planner-vorm-vooruit" className="tc-planner-vorm" title="Vorm vooruit" subtitle="hoe fris je bent als je dit plan volgt" defaultOpen>
          <VormVooruit vooruit={vooruit} />
        </CollapsibleCard>
      )}

      <div className="tc-planner">
        {[0, DAGEN_PER_KOLOM].map((start) => (
        <section className="tc-planner-kolom" key={start}
          aria-label={`${formatDateNL(days[start].date)} tot en met ${formatDateNL(days[start + DAGEN_PER_KOLOM - 1].date)}`}>
          <div className="tc-planner-weekkop">
            <h2>{weekNaam(days[start].date)} <span>{kortDatum(days[start].date)} t/m {kortDatum(days[start + DAGEN_PER_KOLOM - 1].date)}</span></h2>
            {/* Wat het blokplan voor deze week wil: één planning, de lange lijn staat er gewoon in. */}
            {blokWeken.has(days[start].date) && <WeekKop week={blokWeken.get(days[start].date)} huidig={days[start].date === maandagVan(todayStr())} />}
          </div>
        {days.slice(start, start + DAGEN_PER_KOLOM).map((day) => {
          const empty = isRustdag(day);
          // Een reeks lege dagen wordt één regel. Twee weken vooruit kijken
          // levert al gauw tien "rustdag"-regels op, en dan staat de vorm van
          // je week — waar de zware dagen zitten en wat ertussen past — over
          // anderhalf scherm uitgesmeerd. Losse rustdagen blijven wél staan:
          // die zijn onderdeel van het ritme, geen opvulling.
          const reeks = rustReeksen.get(day.date);
          if (empty && !rustLos && rustVerborgen.has(day.date)) {
            return null; // zit in de reeks die hierboven al is samengevat
          }
          if (empty && !rustLos && reeks) {
            return (
              <button
                className="tc-planner-day tc-planner-rust"
                key={day.date}
                onClick={() => setRustUitgeklapt(true)}
                title="Toon de losse rustdagen"
              >
                <Moon size={15} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                <span>
                  {reeks.lengte} rustdagen
                  <span className="tc-planner-date"> · {formatDateNL(day.date)} t/m {formatDateNL(reeks.eind)}</span>
                </span>
              </button>
            );
          }
          return (
            <div className={"tc-planner-day" + (day.isToday ? " tc-planner-today" : "")} key={day.date}>
              <div className="tc-planner-daylabel">
                <span className="tc-planner-weekday" aria-label={day.weekday}>{tweeWeken ? day.weekday : day.weekday.slice(0, 2)}</span>
                <span className="tc-planner-date">{kortDatum(day.date)}</span>
                {day.isToday && <span className="tc-hint-badge tc-badge-strength">vandaag</span>}
                {pauzes.some((p) => p.van <= day.date && p.tot >= day.date) && <span className="tc-hint-badge tc-badge-event">pauze</span>}
                {vormOpDag.has(day.date) && !empty && (
                  <span className="tc-planner-date" title="De vorm waarmee je deze dag begint">vorm {metTeken(vormOpDag.get(day.date))}</span>
                )}
              </div>

              <div className="tc-planner-sessions">
                {empty && <span className="tc-planner-empty">rustdag</span>}

                {day.schets.map((d) => (
                  <div className={"tc-planner-session tc-planner-schets tc-planner-" + (d.discipline === "kracht" ? "strength" : "cardio")}
                    key={`schets-${d.discipline}`} title="Uit het blokplan; de wekelijkse planning werkt dit uit">
                    {d.discipline === "kracht"
                      ? <Dumbbell size={16} style={{ color: "var(--strength)", flexShrink: 0 }} />
                      : <Activity size={16} style={{ color: "var(--cardio)", flexShrink: 0 }} />}
                    <div className="tc-gpxbatch-info">
                      <span className="tc-planner-type">
                        {d.discipline === "kracht" ? krachtNaam(d.titel) : d.titel} <span className="tc-hint-badge tc-badge-schets">voorlopig</span>
                      </span>
                      {d.kort && <span className="tc-history-detail">{d.kort}</span>}
                    </div>
                  </div>
                ))}

                {day.events.map((e) => (
                  <div className={"tc-planner-session tc-planner-event" + (e.voltooid ? " tc-event-done" : "")} key={e.id}>
                    {e.voltooid
                      ? <Trophy size={16} style={{ color: "var(--event)", flexShrink: 0 }} />
                      : <Flag size={16} style={{ color: "var(--event)", flexShrink: 0 }} />}
                    <div className="tc-gpxbatch-info">
                      <span className="tc-planner-type">{e.name}</span>
                      {e.voltooid ? (
                        <>
                          {/* Once ridden, the numbers are the interesting part —
                              not the fact that it was scheduled. */}
                          <span className="tc-event-notes">
                            volbracht
                            {e.sessie.distanceKm ? ` · ${e.sessie.distanceKm} km` : ""}
                            {e.sessie.durationMin ? ` · ${Math.floor(e.sessie.durationMin / 60)}u ${Math.round(e.sessie.durationMin % 60)}m` : ""}
                            {e.sessie.elevationGainM ? ` · ↑${e.sessie.elevationGainM}m` : ""}
                          </span>
                          <span className="tc-history-detail">
                            {e.sessie.avgHr ? `${e.sessie.avgHr}/${e.sessie.maxHr || "–"} bpm` : ""}
                            {e.sessie.avgPower ? ` · ${e.sessie.avgPower} W${e.sessie.normalizedPower ? ` (NP ${e.sessie.normalizedPower})` : ""}` : ""}
                          </span>
                          <button className="tc-btn tc-btn-ghost tc-btn-sm tc-planner-analyse"
                            onClick={() => onOpenSession && onOpenSession(e.sessie.id)}>
                            Bekijk de rit
                          </button>
                        </>
                      ) : (
                        <span className="tc-event-notes">
                          {e.type || "evenement"}
                          {e.target ? ` · doel: ${e.target}` : ""}
                          {e.daysUntil >= 0 ? ` · over ${e.daysUntil} dagen` : ""}
                        </span>
                      )}
                    </div>
                  </div>
                ))}

                {day.strength.map((s) => (
                  <div className="tc-planner-session tc-disc-kracht tc-status-gedaan" key={s.id}>
                    <StatusIcon status="gedaan" />
                    <div className="tc-gpxbatch-info">
                      <span className="tc-planner-type"><Dumbbell size={12} style={{ marginRight: 5, color: "var(--strength)" }} />{krachtNaam(s.dayName)}</span>
                      <span className="tc-event-notes">
                        gedaan
                        {s.durationMin ? ` · ${s.durationMin} min` : ""}
                        {s.avgHr ? ` · gem. ${s.avgHr} bpm` : ""}
                        {s.rpe ? ` · RPE ${s.rpe}` : ""}
                      </span>
                      <button className="tc-btn tc-btn-ghost tc-btn-sm tc-planner-analyse" onClick={() => onOpenKracht?.(s.id)}>
                        Bekijk analyse
                      </button>
                    </div>
                  </div>
                ))}

                {day.extra.map((c) => (
                  <div className="tc-planner-session tc-disc-cardio tc-status-gedaan" key={c.id}>
                    <StatusIcon status="gedaan" />
                    <div className="tc-gpxbatch-info">
                      <span className="tc-planner-type"><Activity size={12} style={{ marginRight: 5, color: "var(--cardio)" }} />{c.type || "Cardio"} <span className="tc-planner-moment">extra</span></span>
                      <span className="tc-event-notes">
                        {["gedaan", c.distanceKm && `${c.distanceKm} km`, formatDuration(c.durationMin), c.avgHr && `gem. ${c.avgHr} bpm`]
                          .filter(Boolean).join(" · ")}
                      </span>
                      <button className="tc-btn tc-btn-ghost tc-btn-sm tc-planner-analyse" onClick={() => onOpenSession?.(c.id)}>
                        Bekijk analyse
                      </button>
                    </div>
                  </div>
                ))}

                {day.committed.map((p) => (
                  <div className={`tc-planner-session tc-disc-${p.discipline === "kracht" ? "kracht" : "cardio"} tc-status-${p.status}${p.inPauze ? " tc-in-pauze" : ""}${[openId, movingId, fileId].includes(p.id) ? " tc-open" : ""}`} key={p.id}>
                    {!p.sessie && (
                      <button className="tc-planner-meer" aria-expanded={openId === p.id} aria-label={`${naamVan(p)}: hele training tonen`}
                        onClick={() => setOpenId(openId === p.id ? null : p.id)} />
                    )}
                    <StatusIcon status={p.inPauze ? "pauze" : p.status} />
                    <div className="tc-gpxbatch-info">
                      <span className="tc-planner-type">
                        {p.discipline === "kracht"
                          ? <Dumbbell size={12} style={{ marginRight: 5, color: "var(--strength)" }} />
                          : <Activity size={12} style={{ marginRight: 5, color: "var(--cardio)" }} />}
                        {naamVan(p)}
                        {p.subType && <span className="tc-planner-moment">{subTypeLabel(p.subType)}</span>}
                        {p.surface && <span className="tc-planner-moment">{surfaceLabel(p.surface)}</span>}
                        {p.timeOfDay && <span className="tc-planner-moment">{p.timeOfDay}</span>}
                        {/* Blijft staan waar hij stond, maar is herkenbaar als
                            restant van advies dat je inmiddels hebt vervangen. */}
                        {p.verouderd && <span className="tc-hint-badge tc-badge-warning">ouder advies</span>}
                      </span>
                      <span className="tc-event-notes" title={p.description}>{p.description}</span>

                      {/* Alleen voor een training die nog moet gebeuren: een
                          bestand voor een rit van vorige week maken heeft geen
                          zin, en kracht gaat niet in een trainer. */}
                      {p.discipline === "kracht" && Array.isArray(p.krachtDoelen) && p.status === "gepland" && (
                        <span className="tc-planner-targets tc-mono">
                          {p.krachtDoelen.map((d) => `${d.naam}${d.gewichtKg != null ? ` ${gewichtTekst(d.gewichtKg)}` : ""}`).join(" · ")}
                        </span>
                      )}
                      {p.discipline !== "kracht" && p.status === "gepland" && p.structuur && fileId !== p.id && (
                        <span className="tc-planner-moment" style={{ marginLeft: 0, alignSelf: "flex-start" }}>trainingsbestand klaar</span>
                      )}
                      {p.discipline !== "kracht" && p.status === "gepland" && fileId === p.id && (
                        <WorkoutFilePanel plan={p} onChanged={load} onStartTrainer={onStartTrainer} />
                      )}

                      {p.verouderd && (
                        <div className="tc-actionbar" style={{ marginTop: 6, gap: 8 }}>
                          <span className="tc-import-help" style={{ margin: 0 }}>
                            Deze training komt uit een eerder advies en staat niet in je huidige plan.
                          </span>
                          <button className="tc-btn tc-btn-ghost tc-btn-sm"
                            onClick={() => act(() => api.keepPlannedSession(p.id))}>
                            Toch doen
                          </button>
                          <button className="tc-btn tc-btn-ghost tc-btn-sm"
                            onClick={() => act(() => api.deletePlannedSession(p.id))}>
                            Verwijderen
                          </button>
                        </div>
                      )}

                      {/* What actually happened, for a session that's been done —
                          the same treatment a completed event gets. */}
                      {p.sessie && p.sessie.discipline === "cardio" && (
                        <>
                          <span className="tc-planner-result">
                            {p.sessie.distanceKm ? `${p.sessie.distanceKm} km` : ""}
                            {p.sessie.durationMin ? ` · ${formatDuration(p.sessie.durationMin)}` : ""}
                            {p.sessie.avgHr ? ` · ${p.sessie.avgHr}${p.sessie.maxHr ? `/${p.sessie.maxHr}` : ""} bpm` : ""}
                            {p.sessie.avgPower ? ` · ${p.sessie.avgPower} W${p.sessie.normalizedPower ? ` (NP ${p.sessie.normalizedPower})` : ""}` : ""}
                            {p.sessie.elevationGainM ? ` · ↑${p.sessie.elevationGainM}m` : ""}
                          </span>
                          <button className="tc-btn tc-btn-ghost tc-btn-sm tc-planner-analyse"
                            onClick={() => onOpenSession && onOpenSession(p.sessie.id)}>
                            Bekijk analyse
                          </button>
                        </>
                      )}
                      {p.sessie && p.sessie.discipline === "kracht" && (
                        <>
                        <span className="tc-planner-result">
                          {p.sessie.oefeningen && p.sessie.oefeningen.length
                            ? p.sessie.oefeningen.join(" · ")
                            : "gedaan"}
                          {p.sessie.durationMin ? ` · ${p.sessie.durationMin} min` : ""}
                          {p.sessie.avgHr ? ` · gem. ${p.sessie.avgHr} bpm` : ""}
                          {p.sessie.rpe ? ` · RPE ${p.sessie.rpe}` : ""}
                        </span>
                        <button className="tc-btn tc-btn-ghost tc-btn-sm tc-planner-analyse"
                          onClick={() => onOpenKracht?.(p.sessie.id)}>
                          Bekijk analyse
                        </button>
                        </>
                      )}

                      {movingId === p.id && (
                        <div className="tc-move-row">
                          <input className="tc-input tc-move-input" type="date" aria-label={`Nieuwe dag voor ${naamVan(p)}`}
                            defaultValue={p.status === "overgeslagen" ? "" : p.date}
                            onChange={(e) => {
                              const newDate = e.target.value;
                              if (!newDate || newDate === p.date) return;
                              setMovingId(null);
                              act(async () => {
                                const r = await api.movePlannedSession(p.id, newDate);
                                if (r.waarschuwing) setFillMessage(r.waarschuwing);
                              });
                            }} />
                          <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={() => setMovingId(null)}>
                            Annuleren
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="tc-planned-actions">
                      {p.status === "gepland" && (
                        <button className="tc-done-btn" disabled={busy}
                          aria-label={`${naamVan(p)} op gedaan zetten`} title="Gedaan"
                          onClick={() => act(() => api.updatePlannedSession(p.id, "gedaan"))}>
                          <Check size={18} strokeWidth={3} />
                        </button>
                      )}
                      {p.status === "gepland" && p.locked && (
                        <Lock size={14} className="tc-planner-lock" aria-label="Vaste afspraak" />
                      )}
                      <div className="tc-menu-wrap">
                        <button className="tc-menu-btn" disabled={busy}
                          aria-label={`Meer acties voor ${naamVan(p)}`} aria-expanded={menuId === p.id}
                          onClick={() => setMenuId(menuId === p.id ? null : p.id)}>
                          <MoreVertical size={18} />
                        </button>
                        {menuId === p.id && (
                          <div className="tc-menu" role="menu">
                            {p.status === "gepland" && (
                              <>
                                {/* Deliberately available before the day is over: deciding in the
                                    morning that a session isn't happening is normal, and waiting
                                    for the automatic sweep at midnight helps nobody. */}
                                <button role="menuitem" onClick={() => { setMenuId(null); act(() => api.updatePlannedSession(p.id, "overgeslagen")); }}>
                                  <SkipForward size={15} /> Overslaan
                                </button>
                                {verplaatsKnop(p)}
                                <button role="menuitem" onClick={() => { setMenuId(null); act(() => api.lockPlannedSession(p.id, !p.locked)); }}>
                                  {p.locked ? <Unlock size={15} /> : <Lock size={15} />}
                                  {p.locked ? " Losmaken (coach mag wijzigen)" : " Vastzetten (coach laat staan)"}
                                </button>
                                {p.discipline !== "kracht" && (
                                  <button role="menuitem" onClick={() => { setMenuId(null); setFileId(fileId === p.id ? null : p.id); }}>
                                    <FileDown size={15} /> Trainingsbestand
                                  </button>
                                )}
                              </>
                            )}
                            {/* Alsnog afvinken, ook als de dag allang voorbij is.
                                "Ongedaan maken" zet hem terug op gepland, en dan zet
                                de automaat hem meteen weer op overgeslagen omdat er
                                niets gelogd is — zonder deze knop kom je daar dus
                                niet uit. */}
                            {p.status === "overgeslagen" && (
                              <>
                                {verplaatsKnop(p)}
                                <button role="menuitem" onClick={() => { setMenuId(null); act(() => api.updatePlannedSession(p.id, "gedaan")); }}>
                                  <Check size={15} /> Toch gedaan
                                </button>
                              </>
                            )}
                            {/* A wrong call should be correctable — an accidental "overslaan"
                                otherwise sticks around in your adherence figures. */}
                            {(p.status === "gedaan" || p.status === "overgeslagen") && (
                              <button role="menuitem" onClick={() => { setMenuId(null); act(() => api.updatePlannedSession(p.id, "gepland")); }}>
                                <RotateCcw size={15} /> Ongedaan maken
                              </button>
                            )}
                            <button role="menuitem" className="tc-menu-danger"
                              onClick={() => { setMenuId(null); act(() => api.deletePlannedSession(p.id)); }}>
                              <Trash2 size={15} /> Verwijderen
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}

                {day.proposed.map((p) => {
                  const replaced = p.replacesId ? day.committed.find((c) => c.id === p.replacesId) : null;
                  return (
                    <div className="tc-planner-session tc-status-voorgesteld" key={p.id}>
                      {p.discipline === "kracht"
                        ? <Dumbbell size={16} style={{ color: "var(--strength)", flexShrink: 0 }} />
                        : <Clock size={16} style={{ color: "var(--cardio)", flexShrink: 0 }} />}
                      <div className="tc-gpxbatch-info">
                        <span className="tc-planner-type">
                          {naamVan(p)}
                          <span className="tc-planner-proposed-tag">
                            {replaced ? "wijziging" : "nieuw voorstel"}
                          </span>
                        </span>
                        {replaced && (
                          <span className="tc-planner-diff">
                            <span className="tc-planner-diff-old">{replaced.description}</span>
                            <ArrowRight size={12} />
                            <span>{p.description}</span>
                          </span>
                        )}
                        {!replaced && <span className="tc-event-notes">{p.description}</span>}
                      </div>
                      <div className="tc-planned-actions">
                        <button className="tc-btn tc-btn-cardio tc-btn-sm" disabled={busy}
                          onClick={() => act(() => api.acceptProposal(p.id))}>
                          {replaced ? "Wijzig" : "Accepteer"}
                        </button>
                        <button className="tc-icon-btn" title="Afwijzen — de coach onthoudt dit"
                          disabled={busy} onClick={() => act(() => api.declineProposal(p.id, null))}>
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        </section>
        ))}
      </div>
      {rustUitgeklapt && !tweeWeken && rustReeksen.size > 0 && (
        <button className="tc-btn tc-btn-ghost tc-btn-sm" style={{ marginTop: 10 }} onClick={() => setRustUitgeklapt(false)}>
          Rustdagen weer samenvatten
        </button>
      )}

      {data.samenvatting.opvolgingPercentage !== null && (
        <div style={{ marginTop: 18 }}>
          <CijferTegels tegels={[
            { kleur: "teal", titel: "Gedaan", waarde: data.samenvatting.gedaan },
            { kleur: "rood", titel: "Overgeslagen", waarde: data.samenvatting.overgeslagen },
            { kleur: "paars", titel: "Opgevolgd", waarde: data.samenvatting.opvolgingPercentage, eenheid: "%" },
          ]} />
        </div>
      )}
      <Uitleg titel="Hoe lees je de planning?" begrippen={["voorspeldeVorm", "vorm", "belasting", "afvinken", "extra", "opgevolgd", "blokplan"]} />
    </div>
  );
}

function AddSessionForm({ onAdded, onError }) {
  const [date, setDate] = useState(todayStr());
  const [discipline, setDiscipline] = useState("cardio");
  const [type, setType] = useState(CARDIO_TYPES[0]);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true);
    try {
      await api.createPlannedSession({ date, type, description, discipline });
      onAdded();
    } catch (e) {
      onError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="tc-card">
      <div className="tc-form-row">
        <div>
          <label className="tc-label">Datum</label>
          <input className="tc-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="tc-label">Soort</label>
          <select className="tc-input" value={discipline}
            onChange={(e) => { setDiscipline(e.target.value); setType(e.target.value === "kracht" ? "" : CARDIO_TYPES[0]); }}>
            <option value="cardio">Cardio</option>
            <option value="kracht">Krachttraining</option>
          </select>
        </div>
      </div>
      <div className="tc-form-row">
        <div>
          <label className="tc-label">{discipline === "kracht" ? "Trainingsdag" : "Type"}</label>
          {discipline === "kracht" ? (
            <input className="tc-input" value={type} onChange={(e) => setType(e.target.value)}
              placeholder="bv. Dag A - Push" />
          ) : (
            <select className="tc-input" value={type} onChange={(e) => setType(e.target.value)}>
              {CARDIO_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          )}
        </div>
      </div>
      <label className="tc-label">Invulling</label>
      <input className="tc-input" value={description} onChange={(e) => setDescription(e.target.value)}
        placeholder="bv. 90 min duurrit, zone 2, 180-200W" />
      <div className="tc-actionbar">
        <button className="tc-btn tc-btn-event" onClick={submit} disabled={saving}>
          {saving ? <Loader2 className="spin" size={15} /> : <Plus size={15} />} Inplannen
        </button>
      </div>
    </div>
  );
}

function StatusIcon({ status }) {
  if (status === "gedaan") return <Check size={16} style={{ color: "var(--cardio)", flexShrink: 0 }} />;
  if (status === "pauze") return <Palmtree size={16} aria-label="pauze" style={{ color: "var(--text-muted)", flexShrink: 0 }} />;
  if (status === "overgeslagen") return <X size={16} style={{ color: "var(--alarm)", flexShrink: 0 }} />;
  return <Clock size={16} style={{ color: "var(--text-muted)", flexShrink: 0 }} />;
}
