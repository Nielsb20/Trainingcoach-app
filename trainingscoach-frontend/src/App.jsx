import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { Loader2, RefreshCw, X } from "lucide-react";

import { NAV, SETTINGS_NAV, LOG_KINDS } from "./lib/constants";
import * as api from "./api/client";
import { storedRide, clearStoredRide } from "./lib/ergRide";

import ErrorBoundary from "./components/shared/ErrorBoundary";
import SchemaTab from "./components/SchemaTab";
import KrachtTab from "./components/KrachtTab";
import { startKracht } from "./lib/krachtsessie";

/**
 * Tabs beyond the first two are loaded when they are opened.
 *
 * The charting library is the bulk of the bundle and six screens pull it in,
 * so it was downloaded before the first screen could render — on a phone away
 * from wifi that is the whole wait. Splitting per tab means you only fetch the
 * charts once you ask for one.
 *
 * Schema and Kracht stay eager: Kracht is what you reach for mid-workout, where
 * a loading flash is most annoying and a flaky connection most likely, and
 * Schema is small. Vandaag is where the app opens, but it only draws cards and
 * no charts, so its chunk is tiny.
 */
const CardioTab = lazy(() => import("./components/CardioTab"));
const EventsTab = lazy(() => import("./components/EventsTab"));
const GeschiedenisTab = lazy(() => import("./components/GeschiedenisTab"));
const CoachTab = lazy(() => import("./components/CoachTab"));
const KrachtDetail = lazy(() => import("./components/KrachtDetail"));
const SessionDetail = lazy(() => import("./components/SessionDetail"));
const IndoorTab = lazy(() => import("./components/IndoorTab"));
const ErgRit = lazy(() => import("./components/ErgRit"));
const PlannerTab = lazy(() => import("./components/PlannerTab"));
const TodayTab = lazy(() => import("./components/TodayTab"));

function TabLoading() {
  return (
    <div className="tc-loading">
      <Loader2 className="spin" size={20} />
      <span>Laden…</span>
    </div>
  );
}

const VERVERS_NA_MS = 5 * 60 * 1000;
const EMPTY_SCHEMA = { days: [], cardioDays: [], profile: {} };

export default function App() {
  // De app opent op Vandaag: wat staat er, hoe is je herstel, wat zei de
  // coach. Hij opende op Schema, en dat is een scherm dat je eens per maand
  // aanpast.
  const [tab, setTab] = useState("vandaag");
  const [logKind, setLogKind] = useState("kracht");
  const [settingsPage, setSettingsPage] = useState("schema");
  const [voortgangSub, setVoortgangSub] = useState("week");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");

  const [schema, setSchema] = useState(EMPTY_SCHEMA);
  // Telt op na elke opslag, voor schermen waarvan de server het rekenwerk doet.
  const [schemaBewaard, setSchemaBewaard] = useState(0);
  const [workoutLogs, setWorkoutLogs] = useState([]);
  const [cardioLogs, setCardioLogs] = useState([]);
  const [weightLogs, setWeightLogs] = useState([]);
  const [events, setEvents] = useState([]);
  const [coachHistory, setCoachHistory] = useState([]);

  const [pendingProposals, setPendingProposals] = useState(0);
  // Which session's detail panel is open, if any.
  const [detailSessionId, setDetailSessionId] = useState(null);
  const [detailKrachtId, setDetailKrachtId] = useState(null);
  // Een rit op de trainer: null, of { plan } (plan null = vrij rijden).
  const [rit, setRit] = useState(null);
  // Een rit die niet is opgeslagen omdat de app er tussenuit viel.
  const [losseRit, setLosseRit] = useState(storedRide);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState(null);

  // Schema edits happen locally as the user types; we debounce the PUT so we
  // aren't firing a request on every keystroke.
  const schemaFirstLoad = useRef(true);
  const schemaSaveTimer = useRef(null);
  // Pas waar als het schema echt van de server kwam. Zonder die grens bewaarde
  // een wijziging na een mislukte start het lege beginschema, over je eigen heen.
  const schemaGeladen = useRef(false);
  const schemaNogOpslaan = useRef(null);
  const laatstGeladen = useRef(0);
  // Het schema zoals de server het na opslaan aanvulde. Dat hoeft niet nog eens terug.
  const schemaAangevuld = useRef(null);

  async function bewaarSchemaNu() {
    clearTimeout(schemaSaveTimer.current);
    const wacht = schemaNogOpslaan.current;
    if (!wacht) return;
    schemaNogOpslaan.current = null;
    if (wacht === schemaAangevuld.current) return;
    try {
      const { profile } = await api.saveSchema(wacht);
      // De server houdt bij vanaf welke dag een FTP geldt, en daar rekent de
      // belasting hier ook mee. Typte je intussen door, dan komt het bij de
      // volgende opslag.
      if (profile) {
        const aangevuld = {
          ...wacht,
          profile: { ...wacht.profile, ftpHistorie: profile.ftpHistorie, ftpBevestigdOp: profile.ftpBevestigdOp },
        };
        schemaAangevuld.current = aangevuld;
        setSchema((s) => (s === wacht ? aangevuld : s));
      }
      setSchemaBewaard((n) => n + 1);
    } catch (err) {
      schemaNogOpslaan.current = schemaNogOpslaan.current || wacht;
      throw new Error("schema opslaan mislukt: " + err.message);
    }
  }

  async function loadAll() {
    await bewaarSchemaNu(); // anders haalt verversen een net getypte wijziging weg
    const data = await api.loadAll();
    setLoadError("");
    schemaGeladen.current = true;
    laatstGeladen.current = Date.now();
    schemaFirstLoad.current = true; // don't echo the freshly-loaded schema straight back
    setSchema({
      days: data.schema.days || [],
      cardioDays: data.schema.cardioDays || [],
      profile: data.schema.profile || {},
    });
    setWorkoutLogs(data.workoutLogs);
    setCardioLogs(data.cardioLogs);
    setWeightLogs(data.weightLogs);
    setEvents(data.events);
    setCoachHistory(data.coachHistory);

    // Automatic runs can add proposals while the app is closed, so surface the
    // count on the nav rather than leaving them to be discovered by chance.
    try {
      const planned = await api.getPlannedSessions(4);
      setPendingProposals(planned.plans.filter((p) => p.status === "voorgesteld").length);
    } catch {
      setPendingProposals(0); // a failure here shouldn't block the whole load
    }
  }

  useEffect(() => {
    (async () => {
      try {
        await loadAll();
      } catch (err) {
        setLoadError(err.message);
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (!loaded || !schemaGeladen.current) return;
    if (schemaFirstLoad.current) {
      schemaFirstLoad.current = false;
      return;
    }
    schemaNogOpslaan.current = schema;
    schemaSaveTimer.current = setTimeout(() => {
      bewaarSchemaNu().catch((err) => setActionError(err.message));
    }, 700);
    return () => clearTimeout(schemaSaveTimer.current);
  }, [schema, loaded]);

  // Laat je de app openstaan, dan stond er de volgende ochtend nog het beeld van
  // gisteren. Kom je na een tijdje terug, dan haalt hij alles stil opnieuw op.
  // Niet tijdens een rit: dan telt elke seconde en verandert er toch niets.
  useEffect(() => {
    function terug() {
      if (document.visibilityState !== "visible" || rit) return;
      if (Date.now() - laatstGeladen.current < VERVERS_NA_MS) return;
      loadAll().catch(() => {}); // geen verbinding: het oude beeld blijft staan
    }
    document.addEventListener("visibilitychange", terug);
    return () => document.removeEventListener("visibilitychange", terug);
  }, [rit]);

  // Na een teruggezette back-up of een overgenomen voorstel geldt wat er op de
  // server staat, en niet een wijziging die hier nog in de wacht stond.
  function laadNieuwSchema() {
    schemaNogOpslaan.current = null;
    return loadAll();
  }

  async function handleRefresh() {
    setRefreshing(true);
    setActionError("");
    try {
      await loadAll();
      setLastRefreshed(new Date());
    } catch (err) {
      setActionError("Verversen mislukt: " + err.message);
    } finally {
      setRefreshing(false);
    }
  }

  /**
   * Wraps a write so a failed request surfaces in the UI instead of silently
   * leaving the screen out of sync with the server — the exact failure mode
   * that made data appear to vanish in the artifact prototype.
   */
  async function withErrorHandling(fn, failureMessage) {
    setActionError("");
    try {
      await fn();
      return true;
    } catch (err) {
      setActionError(`${failureMessage}: ${err.message}`);
      return false;
    }
  }

  const addWorkoutLog = (entry) =>
    withErrorHandling(async () => {
      await api.createWorkoutLog(entry);
      setWorkoutLogs(await api.getWorkoutLogs());
    }, "Training opslaan mislukt");

  const updateWorkoutLog = (id, entry) =>
    withErrorHandling(async () => {
      await api.updateWorkoutLog(id, entry);
      setWorkoutLogs(await api.getWorkoutLogs());
    }, "Training bijwerken mislukt");

  const deleteWorkoutLog = (id) =>
    withErrorHandling(async () => {
      await api.deleteWorkoutLog(id);
      setWorkoutLogs(await api.getWorkoutLogs());
    }, "Training verwijderen mislukt");

  const addCardioLog = (entry) =>
    withErrorHandling(async () => {
      await api.createCardioLog(entry);
      setCardioLogs(await api.getCardioLogs());
    }, "Cardiosessie opslaan mislukt");

  const addCardioLogsBulk = (entries, source) =>
    withErrorHandling(async () => {
      await api.createCardioLogsBulk(entries, source);
      setCardioLogs(await api.getCardioLogs());
    }, "Sessies importeren mislukt");

  /** After a Strava sync: only the cardio list can have changed. */
  const refreshCardioLogs = () =>
    withErrorHandling(async () => {
      setCardioLogs(await api.getCardioLogs());
    }, "Sessies verversen mislukt");

  async function naTrainerrit(sessie) {
    setRit(null);
    await refreshCardioLogs();
    setDetailSessionId(sessie.id);
  }

  const bewaarLosseRit = () =>
    withErrorHandling(async () => {
      const sessie = await api.saveTrainerRide(losseRit);
      clearStoredRide();
      setLosseRit(null);
      await naTrainerrit(sessie);
    }, "Rit opslaan mislukt");

  const deleteCardioLog = (id) =>
    withErrorHandling(async () => {
      await api.deleteCardioLog(id);
      setCardioLogs(await api.getCardioLogs());
    }, "Cardiosessie verwijderen mislukt");

  const addWeightLog = (entry) =>
    withErrorHandling(async () => {
      await api.createWeightLog(entry);
      setWeightLogs(await api.getWeightLogs());
    }, "Gewicht opslaan mislukt");

  const deleteWeightLog = (id) =>
    withErrorHandling(async () => {
      await api.deleteWeightLog(id);
      setWeightLogs(await api.getWeightLogs());
    }, "Gewicht verwijderen mislukt");

  const addEvent = (entry) =>
    withErrorHandling(async () => {
      await api.createEvent(entry);
      setEvents(await api.getEvents());
    }, "Evenement opslaan mislukt");

  const updateEvent = (id, entry) =>
    withErrorHandling(async () => {
      await api.updateEvent(id, entry);
      setEvents(await api.getEvents());
    }, "Evenement bijwerken mislukt");

  const deleteEvent = (id) =>
    withErrorHandling(async () => {
      await api.deleteEvent(id);
      setEvents(await api.getEvents());
    }, "Evenement verwijderen mislukt");

  const onCoachAnswered = () =>
    withErrorHandling(async () => {
      setCoachHistory(await api.getCoachHistory());
    }, "Coachgeschiedenis bijwerken mislukt");

  const deleteCoachEntry = (id) =>
    withErrorHandling(async () => {
      await api.deleteCoachEntry(id);
      setCoachHistory(await api.getCoachHistory());
    }, "Coachantwoord verwijderen mislukt");

  if (!loaded) {
    return (
      <div className="tc-loading">
        <Loader2 className="spin" size={22} />
        <span>Gegevens laden…</span>
      </div>
    );
  }

  function openLog(kind) {
    setLogKind(kind);
    setTab("loggen");
  }

  // Vanaf Vandaag meteen naar het juiste onderdeel, niet alleen het tabblad:
  // wie op de hersteltegels tikt wil Herstel zien, niet eerst Kracht.
  function navigeer(naar, onderdeel) {
    if (onderdeel && naar === "voortgang") setVoortgangSub(onderdeel);
    if (onderdeel && naar === "instellingen") setSettingsPage(onderdeel);
    if (onderdeel && naar === "loggen") setLogKind(onderdeel);
    setTab(naar);
  }

  // Op twee plekken bereikbaar: in de zijbalk, en op een telefoon onder Loggen.
  const indoor = (
    <IndoorTab ftp={schema.profile?.ftp || null} cardioLogs={cardioLogs} onStart={(plan) => setRit({ plan })} />
  );

  // Een functie en geen eigen component: binnen App gedefinieerd zou React
  // elke knop bij iedere render als nieuw onderdeel zien en opnieuw opbouwen.
  function navButton(item, className = "") {
    const Icon = item.icon;
    return (
      <button
        key={item.id}
        className={"tc-navitem" + (item.primary ? " tc-navitem-primary" : "") + (item.desktopOnly ? " tc-navitem-desktop" : "") + (tab === item.id ? " active" : "") + className}
        onClick={() => setTab(item.id)}
        // Het label staat er als tekst naast, maar een naam op de knop
        // zelf overleeft het ook als de tekst om ruimte wegvalt — en
        // dat is precies wanneer je hem het hardst nodig hebt.
        title={item.label}
        aria-label={item.label}
        aria-current={tab === item.id ? "page" : undefined}
      >
        <span className="tc-navicon"><Icon size={item.primary ? 20 : 17} /></span>
        <span className="tc-navlabel">{item.label}</span>
        {item.id === "planning" && pendingProposals > 0 && (
          <span className="tc-nav-badge">{pendingProposals}</span>
        )}
      </button>
    );
  }

  return (
    <div className="tc-app">
      {/* Eén navigatie voor beide schermformaten. Op een telefoon zet de CSS
          de vijf onderdelen als balk onderin, binnen bereik van je duim; het
          merkje, Instellingen en verversen blijven bovenaan. Twee aparte
          menu's zouden elke knop dubbel in de pagina zetten. */}
      <nav className="tc-sidebar" aria-label="Hoofdmenu">
        <div className="tc-brand">
          <img className="tc-brand-mark" src="/logo.svg" alt="BrouwerPower" />
          <span className="tc-brand-name">Trainingscoach</span>
        </div>
        <div className="tc-navlist">
          {NAV.map((n) => navButton(n))}
        </div>
        <div className="tc-sidebar-footer">
          {navButton(SETTINGS_NAV, " tc-settings-btn")}
          <button className="tc-navitem tc-refresh-btn" onClick={handleRefresh} disabled={refreshing}
            title="Gegevens opnieuw ophalen" aria-label="Ververs gegevens">
            <RefreshCw size={16} className={refreshing ? "spin" : ""} />
            <span>{refreshing ? "Verversen…" : "Ververs gegevens"}</span>
          </button>
          {lastRefreshed && (
            <span className="tc-refresh-timestamp">
              Laatst ververst: {lastRefreshed.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
          <span className="tc-copyright">© 2026 Trainingscoach</span>
        </div>
      </nav>

      <main className="tc-main">
        {loadError && (
          <div className="tc-savebanner">
            <span>
              ⚠️ Kon geen verbinding maken met de server ({loadError}). Hieronder staat daarom nog niets van jezelf.
            </span>
            <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={handleRefresh} disabled={refreshing}>Opnieuw proberen</button>
          </div>
        )}
        {actionError && (
          <div className="tc-savebanner">
            <span>⚠️ {actionError}</span>
            <button className="tc-icon-btn" onClick={() => setActionError("")} aria-label="Melding sluiten">
              <X size={14} />
            </button>
          </div>
        )}

        {losseRit && !rit && (
          <div className="tc-savebanner" role="status">
            <span>Er staat nog een rit van {Math.round(losseRit.samples.length / 60)} min op dit apparaat die niet is opgeslagen.</span>
            <button className="tc-btn tc-btn-cardio tc-btn-sm" onClick={bewaarLosseRit}>Opslaan</button>
            <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={() => { clearStoredRide(); setLosseRit(null); }}>Weggooien</button>
          </div>
        )}

        {/* resetKey = het tabblad: overstappen geeft een nieuwe kans, want de
            fout zat vrijwel zeker in het scherm dat je net verliet. */}
        <ErrorBoundary resetKey={tab + logKind + settingsPage + voortgangSub}>
        <Suspense fallback={<TabLoading />}>
        {tab === "vandaag" && (
          <TodayTab
            schema={schema}
            cardioLogs={cardioLogs}
            events={events}
            coachHistory={coachHistory}
            onNavigate={navigeer}
            onStartStrength={() => { startKracht(); openLog("kracht"); }}
            onStartTrainer={(plan) => setRit({ plan })}
            workoutLogs={workoutLogs}
            onOpenSession={setDetailSessionId}
            onOpenKracht={setDetailKrachtId}
            onStravaImported={refreshCardioLogs}
            onOpgehaald={loadAll}
          />
        )}
        {tab === "planning" && <PlannerTab onOpenSession={setDetailSessionId} onOpenKracht={setDetailKrachtId} onStartTrainer={(plan) => setRit({ plan })} />}
        {tab === "indoor" && indoor}
        {tab === "loggen" && (
          <>
            <div className="tc-subtabs" role="tablist" aria-label="Wat wil je loggen">
              {LOG_KINDS.map((k) => (
                <button key={k.id} role="tab" aria-selected={logKind === k.id}
                  className={"tc-subtab" + (logKind === k.id ? (k.id === "kracht" ? " active-strength" : " active-cardio") : "")}
                  onClick={() => setLogKind(k.id)}>
                  {k.label}
                </button>
              ))}
            </div>
            {logKind === "kracht" && (
              <KrachtTab schema={schema} workoutLogs={workoutLogs} addWorkoutLog={addWorkoutLog}
                goToSchema={() => { setSettingsPage("schema"); setTab("instellingen"); }} />
            )}
            {logKind === "trainer" && indoor}
            {logKind === "cardio" && (
              <CardioTab
                cardioLogs={cardioLogs}
                addCardioLog={addCardioLog}
                addCardioLogsBulk={addCardioLogsBulk}
                weightLogs={weightLogs}
                onStravaImported={refreshCardioLogs}
                onOpgehaald={loadAll}
              />
            )}
          </>
        )}
        {tab === "voortgang" && (
          <GeschiedenisTab
            onWandeling={refreshCardioLogs}
            schema={schema}
            setSchema={setSchema}
            schemaBewaard={schemaBewaard}
            workoutLogs={workoutLogs}
            cardioLogs={cardioLogs}
            weightLogs={weightLogs}
            updateWorkoutLog={updateWorkoutLog}
            deleteWorkoutLog={deleteWorkoutLog}
            deleteCardioLog={deleteCardioLog}
            onOpenSession={setDetailSessionId}
            onOpenKracht={setDetailKrachtId}
            addWeightLog={addWeightLog}
            deleteWeightLog={deleteWeightLog}
            sub={voortgangSub}
            onPlanning={() => navigeer("planning")}
            onSubChange={setVoortgangSub}
          />
        )}
        {tab === "coach" && (
          <CoachTab
            schema={schema}
            workoutLogs={workoutLogs}
            cardioLogs={cardioLogs}
            events={events}
            weightLogs={weightLogs}
            coachHistory={coachHistory}
            onCoachAnswered={onCoachAnswered}
            deleteCoachEntry={deleteCoachEntry}
            onSchemaReplaced={laadNieuwSchema}
          />
        )}
        {tab === "instellingen" && (
          <>
            <h1 className="tc-title">Instellingen <em>{settingsPage === "schema" ? "schema en app" : "waar je naartoe traint"}</em></h1>
            <div className="tc-subtabs" role="tablist" aria-label="Instellingen">
              <button role="tab" aria-selected={settingsPage === "schema"}
                className={"tc-subtab" + (settingsPage === "schema" ? " active-strength" : "")}
                onClick={() => setSettingsPage("schema")}>Schema en app</button>
              <button role="tab" aria-selected={settingsPage === "evenementen"}
                className={"tc-subtab" + (settingsPage === "evenementen" ? " active-event" : "")}
                onClick={() => setSettingsPage("evenementen")}>Evenementen</button>
            </div>
            <div className="tc-embedded">
              {settingsPage === "schema" && (
                <SchemaTab schema={schema} setSchema={setSchema} onRestored={laadNieuwSchema} goToCoach={() => setTab("coach")} />
              )}
              {settingsPage === "evenementen" && (
                <EventsTab events={events} addEvent={addEvent} updateEvent={updateEvent} deleteEvent={deleteEvent} />
              )}
            </div>
          </>
        )}
        </Suspense>
        </ErrorBoundary>
      </main>

      {rit && (
        <ErrorBoundary resetKey="rit">
          <Suspense fallback={<TabLoading />}>
            <ErgRit plan={rit.plan} ftp={schema.profile?.ftp || null}
              onClose={() => setRit(null)} onSaved={naTrainerrit}
              onFtp={(ftp) => setSchema((s) => ({ ...s, profile: { ...s.profile, ftp } }))} />
          </Suspense>
        </ErrorBoundary>
      )}

      {detailKrachtId && (
        <ErrorBoundary resetKey={detailKrachtId}>
          <Suspense fallback={<TabLoading />}>
            <KrachtDetail logId={detailKrachtId} onClose={() => setDetailKrachtId(null)} />
          </Suspense>
        </ErrorBoundary>
      )}

      {detailSessionId && (
        <ErrorBoundary resetKey={detailSessionId}>
          <Suspense fallback={<TabLoading />}>
            <SessionDetail sessionId={detailSessionId} onRpe={refreshCardioLogs} onClose={() => setDetailSessionId(null)} />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}
