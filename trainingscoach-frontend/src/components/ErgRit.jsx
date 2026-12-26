import { useEffect, useRef, useState } from "react";
import { Bluetooth, HeartPulse, Loader2, Minus, Pause, Play, Plus, Gamepad2, SkipForward, Square, X } from "lucide-react";
import * as api from "../api/client";
import { Trainer, bluetoothSupport, connectHeartRate } from "../lib/trainer";
import { connectClick } from "../lib/zwiftClick";
import { ErgRide, toSegments, averages, rememberedWatts, rememberWatts, storeRide, clearStoredRide } from "../lib/ergRide";
import BlokkenGrafiek from "./shared/BlokkenGrafiek";
import { TEST_ZONDER_FTP } from "../lib/standaardTrainingen";
import { todayStr } from "../lib/calculations";
import { uid, defaultTimeOfDay } from "../lib/uiHelpers";

const STRAVA_KEY = "tc-rit-naar-strava";
const STORE_EVERY = 10; // seconds of riding between rescue copies

const clock = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Een rit op de slimme trainer, in ERG-modus, vanuit de app zelf.
 *
 * Ligt over de hele app heen en niet in een tabblad: wisselen van tabblad zou
 * het scherm afbreken, en daarmee de verbinding en je rit.
 *
 * @param plan  een geplande training met blokken, of null om vrij te rijden
 * @param onFtp zet de uitslag van een FTP-test in je profiel
 */
export default function ErgRit({ plan = null, ftp: ingevuldeFtp, onClose, onSaved, onFtp }) {
  const test = !!plan?.test;
  const ftp = ingevuldeFtp || (test ? TEST_ZONDER_FTP : null);
  const metPlan = !!plan?.structuur?.length;
  const [ride] = useState(() => new ErgRide({
    segments: metPlan && ftp ? toSegments(plan.structuur, ftp) : null,
    watts: rememberedWatts(ftp),
    test,
    cooldownWatts: ftp ? Math.round(ftp * 0.5) : 100,
  }));
  const [, redraw] = useState(0);
  const [verbinding, setVerbinding] = useState("geen");
  const [melding, setMelding] = useState("");
  const [hartslag, setHartslag] = useState(null); // naam van de gekoppelde band
  const [knoppen, setKnoppen] = useState(false); // Zwift Click gekoppeld
  const [stoppen, setStoppen] = useState(false);
  const [neemOver, setNeemOver] = useState(true);
  const [bewaren, setBewaren] = useState(false);
  const [strava, setStrava] = useState(null); // de koppeling, zodra die bekend is
  const [naarStrava, setNaarStrava] = useState(() => {
    try { return localStorage.getItem(STRAVA_KEY) !== "nee"; } catch { return true; }
  });
  const [opgeslagen, setOpgeslagen] = useState(null); // { sessie, bezig, activityId, fout }
  const trainer = useRef(null);
  const band = useRef(null);
  const click = useRef(null);
  const info = useRef(null);
  const afgerond = useRef(false);
  const support = bluetoothSupport();

  const naam = metPlan ? plan.type : "Vrije rit op de trainer";
  const bezig = ride.startedAt !== null;

  function payload() {
    return {
      ...info.current,
      startedAt: ride.startedAt,
      totalSeconds: Math.round((Date.now() - ride.startedAt) / 1000),
      samples: ride.samples,
    };
  }

  // Eén hartslag voor de rit. Hij loopt op de klok én op elke meting: een
  // browser knijpt de klok af zodra het tabblad naar de achtergrond gaat, maar
  // laat bluetoothmetingen door.
  const beat = useRef(() => {});
  const bewaardBij = useRef(0);
  beat.current = () => {
    if (afgerond.current) return;
    const now = Date.now();
    ride.tick(now);
    if (ride.startedAt !== null) trainer.current?.setTarget(ride.target(now));
    if (ride.samples.length - bewaardBij.current >= STORE_EVERY) {
      bewaardBij.current = ride.samples.length;
      storeRide(payload());
    }
  };

  useEffect(() => {
    const id = setInterval(() => { beat.current(); redraw((n) => n + 1); }, 500);
    return () => {
      clearInterval(id);
      trainer.current?.close();
      band.current?.stop();
      click.current?.stop();
    };
  }, []);

  // Het scherm moet aan blijven: je raakt het een uur lang niet aan. De
  // vergrendeling vervalt als je even wegklikt, dus bij terugkomst opnieuw.
  useEffect(() => {
    if (!bezig || !navigator.wakeLock) return;
    let lock = null;
    let weg = false;
    const vraag = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (weg) lock.release();
      } catch { /* bijvoorbeeld in de energiebesparende stand */ }
    };
    vraag();
    document.addEventListener("visibilitychange", vraag);
    return () => {
      weg = true;
      document.removeEventListener("visibilitychange", vraag);
      lock?.release?.();
    };
  }, [bezig]);

  useEffect(() => {
    // Zonder antwoord geen vinkje; de rit zelf opslaan gaat gewoon door.
    if (stoppen) api.getStravaStatus().then(setStrava, () => {});
  }, [stoppen]);

  useEffect(() => {
    if (!bezig || opgeslagen) return;
    const waarschuw = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", waarschuw);
    return () => window.removeEventListener("beforeunload", waarschuw);
  }, [bezig, opgeslagen]);

  async function verbind() {
    setMelding("");
    trainer.current?.close();
    const t = new Trainer({
      onData: (d) => { ride.measure(band.current ? { ...d, hr: undefined } : d, Date.now()); beat.current(); },
      onStatus: (status, tekst) => { setVerbinding(status); setMelding(tekst || ""); },
    });
    try {
      await t.connect();
      trainer.current = t;
    } catch (err) {
      setVerbinding("geen");
      // NotFoundError: je sloot het keuzevenster zelf. Dat is geen fout.
      if (err.name !== "NotFoundError") setMelding(err.message);
    }
  }

  async function verbindHartslag() {
    setMelding("");
    try {
      band.current = await connectHeartRate({
        onHeartRate: (hr) => ride.measure({ hr }, Date.now()),
        onLost: () => { band.current = null; setHartslag(null); },
      });
      setHartslag(band.current.name);
    } catch (err) {
      if (err.name !== "NotFoundError") setMelding(`Hartslagmeter: ${err.message}`);
    }
  }

  async function verbindKnoppen() {
    setMelding("");
    try {
      click.current = await connectClick({
        onPress: (knop) => opKnop.current(knop),
        onLocked: () => {
          setKnoppen(false);
          setMelding("Dit is de linker Click, en die werkt alleen samen met Zwift. Koppel de rechter: die met A, B, Y, Z en de plus.");
        },
      });
      setKnoppen(!click.current.stopped);
    } catch (err) {
      if (err.name !== "NotFoundError") setMelding(`Zwift Click: ${err.message}`);
    }
  }

  // Via een ref, omdat de verbinding langer leeft dan één keer tekenen.
  const opKnop = useRef(() => {});
  opKnop.current = (knop) => {
    if (stoppen || !trainer.current) return; // op het eindscherm start een duw per ongeluk niets
    if (!test && knop === "plus") pasAan(5);
    if (!test && (knop === "min" || knop === "b")) pasAan(-5);
    if (knop === "a") wisselPauze();
    if (knop === "y" && !test && ride.startedAt !== null) slaOver();
  };

  function wisselPauze() {
    if (ride.status === "klaar" || ride.status === "pauze") start();
    else { ride.pause(); redraw((n) => n + 1); }
  }

  function slaOver() {
    ride.skipBlock();
    redraw((n) => n + 1);
  }

  function start() {
    if (!info.current) {
      info.current = { id: `trainer-${uid()}`, planId: plan?.id ?? null, date: todayStr(), timeOfDay: defaultTimeOfDay(), name: naam };
    }
    ride.start(Date.now());
    redraw((n) => n + 1);
  }

  function pasAan(stap) {
    ride.adjust(stap);
    if (!ride.segments) rememberWatts(ride.watts);
    redraw((n) => n + 1);
  }

  async function opslaan() {
    setBewaren(true);
    setMelding("");
    const rit = payload();
    storeRide(rit);
    try {
      const sessie = await api.saveTrainerRide(rit);
      afgerond.current = true;
      clearStoredRide();
      const uitslag = ride.testResult();
      if (uitslag && neemOver) onFtp?.(uitslag.ftp);
      if (!strava?.canUpload || !naarStrava) return await onSaved(sessie);
      // De rit is hier al veilig. De upload krijgt daarom een eigen scherm en
      // kan het opslaan niet meer laten mislukken.
      setOpgeslagen({ sessie, bezig: true });
      try {
        const { activityId } = await api.uploadToStrava(sessie.id);
        setOpgeslagen({ sessie, activityId });
      } catch (err) {
        setOpgeslagen({ sessie, fout: err.message });
      }
    } catch (err) {
      setMelding(`Opslaan mislukt: ${err.message} De rit staat nog op dit apparaat; probeer het opnieuw.`);
      setBewaren(false);
    }
  }

  function weggooien() {
    afgerond.current = true;
    clearStoredRide();
    onClose();
  }

  const now = Date.now();
  const gemiddeld = averages(ride.samples);
  const blok = ride.block();
  const verbonden = trainer.current && verbinding !== "geen";
  const waarde = (key) => ride.current(key, now) ?? "–";

  if (support !== "ok" || (metPlan && !ftp)) {
    return (
      <Venster naam={naam} onClose={onClose}>
        {metPlan && !ftp
          ? <p className="tc-warning-box">Je training staat in procenten van je FTP, en die is nog niet ingevuld. Dat doe je bij Instellingen, onder je profiel.</p>
          : <GeenBluetooth reden={support} />}
      </Venster>
    );
  }

  if (opgeslagen) {
    return (
      <Venster naam={naam}>
        <p role="status">
          De rit is opgeslagen.{" "}
          {opgeslagen.bezig && <><Loader2 size={14} className="tc-spin" /> Hij gaat nu naar Strava…</>}
          {opgeslagen.activityId && <>Hij staat ook op Strava: <a href={`https://www.strava.com/activities/${opgeslagen.activityId}`} target="_blank" rel="noreferrer">bekijk hem daar</a>.</>}
          {!opgeslagen.bezig && !opgeslagen.activityId && !opgeslagen.fout && "Strava is hem nog aan het verwerken."}
        </p>
        {opgeslagen.fout && <p className="tc-warning-box">Naar Strava sturen is niet gelukt: {opgeslagen.fout} Onder Indoor training kun je het opnieuw proberen.</p>}
        <div className="tc-actionbar tc-erg-actions">
          <button className="tc-btn tc-btn-cardio tc-btn-lg" onClick={() => onSaved(opgeslagen.sessie)}>Klaar</button>
        </div>
      </Venster>
    );
  }

  if (stoppen) {
    const kort = ride.ridden < 60;
    const uitslag = ride.testResult();
    return (
      <Venster naam={naam}>
        <div className="tc-detail-stats">
          <Cijfer label="Gereden" waarde={clock(ride.ridden)} />
          <Cijfer label="Gemiddeld" waarde={gemiddeld.power ?? "–"} eenheid="watt" />
        </div>
        {test && !kort && (uitslag ? (
          <div className="tc-card tc-tile-paars">
            <p>Je beste minuut was {uitslag.minute} W. Daarvan is 75% je FTP: <strong>{uitslag.ftp} W</strong>.</p>
            <label className="tc-erg-strava">
              <input type="checkbox" checked={neemOver} disabled={bewaren} onChange={(e) => setNeemOver(e.target.checked)} />
              Zet mijn FTP op {uitslag.ftp} W{ingevuldeFtp ? ` (nu ${ingevuldeFtp} W)` : ""}
            </label>
            <p className="tc-import-help">Je zones en trainingen op vermogen rekenen daar dan mee. Stopte je eerder dan nodig, laat het vinkje dan weg.</p>
          </div>
        ) : <p className="tc-import-help">De test duurde te kort voor een uitslag. Je FTP blijft zoals hij was.</p>)}
        {kort && <p className="tc-import-help">Korter dan een minuut, dus er valt niets op te slaan.</p>}
        {melding && <p className="tc-warning-box">{melding}</p>}
        {!kort && strava?.canUpload && (
          <label className="tc-erg-strava">
            <input type="checkbox" checked={naarStrava} disabled={bewaren} onChange={(e) => {
              setNaarStrava(e.target.checked);
              try { localStorage.setItem(STRAVA_KEY, e.target.checked ? "ja" : "nee"); } catch { /* geen opslag */ }
            }} />
            Ook naar Strava sturen
          </label>
        )}
        <div className="tc-actionbar tc-erg-actions">
          {!kort && (
            <button className="tc-btn tc-btn-cardio tc-btn-lg" disabled={bewaren} onClick={opslaan}>
              {bewaren && <Loader2 size={16} className="tc-spin" />} Rit opslaan
            </button>
          )}
          <button className="tc-btn tc-btn-ghost tc-btn-lg" disabled={bewaren} onClick={() => setStoppen(false)}>Verder rijden</button>
          <button className="tc-btn tc-btn-ghost tc-btn-lg" disabled={bewaren} onClick={weggooien}>Weggooien</button>
        </div>
      </Venster>
    );
  }

  return (
    <Venster naam={naam} onClose={bezig ? null : onClose}>
      {verbinding === "herverbinden" && <p className="tc-warning-box" role="status">Verbinding met de trainer kwijt, bezig met herstellen. Je tijd staat stil.</p>}
      {verbinding === "weg" && (
        <p className="tc-warning-box" role="status">
          De trainer is niet meer te bereiken. Zet hem uit en aan, en <button className="tc-link-btn" onClick={verbind}>verbind opnieuw</button>. Je rit blijft bewaard.
        </p>
      )}
      {melding && <p className="tc-warning-box" role="status">{melding}</p>}

      <div className="tc-erg-main">
        <span className="tc-erg-power tc-mono">{waarde("power")}<small> W</small></span>
        <span className="tc-erg-target">doel <strong className="tc-mono">{bezig ? ride.target(now) : ride.plannedTarget()} W</strong>
          {ride.segments && ride.scale !== 100 && ` (${ride.scale}%)`}</span>
        <span className="tc-erg-target">gem. <strong className="tc-mono">{gemiddeld.power ?? "–"} W</strong></span>
      </div>

      <div className="tc-detail-stats">
        <Cijfer label="Cadans" waarde={waarde("cadence")} eenheid="rpm" gemiddeld={gemiddeld.cadence} />
        <Cijfer label="Hartslag" waarde={waarde("hr")} eenheid="bpm" gemiddeld={gemiddeld.hr} />
        <Cijfer label="Gereden" waarde={clock(ride.ridden)} />
        {ride.segments && !test && <Cijfer label="Nog te gaan" waarde={clock(ride.planSeconds - ride.position)} />}
      </div>

      {ride.segments && (
        <>
          <BlokkenGrafiek segments={ride.segments} ftp={ftp} position={ride.position} />
          <div className="tc-erg-block">
            {blok ? (
              <>
                <span><strong>{blok.label}</strong> nog <strong className="tc-mono">{clock(blok.remaining)}</strong></span>
                {blok.text && <span className="tc-import-help">{blok.text}</span>}
                <span className="tc-import-help">{blok.next ? `Daarna ${blok.next.label.toLowerCase()}, ${clock(blok.next.seconds)} op ${blok.next.from} W` : "Dit is het laatste blok"}</span>
              </>
            ) : (
              <span><strong>Training klaar.</strong> Rij rustig uit of stop.</span>
            )}
          </div>
        </>
      )}

      {ride.status === "wacht" && verbinding !== "herverbinden" && <p className="tc-erg-wait" role="status">Begin met trappen, dan loopt de tijd.</p>}

      {!verbonden ? (
        <div className="tc-actionbar tc-erg-actions">
          <button className="tc-btn tc-btn-cardio tc-btn-lg" disabled={verbinding === "verbinden"} onClick={verbind}>
            {verbinding === "verbinden" ? <Loader2 size={18} className="tc-spin" /> : <Bluetooth size={18} />} Verbind je trainer
          </button>
        </div>
      ) : (
        <>
          <div className="tc-actionbar tc-erg-actions">
            {(ride.status === "klaar" || ride.status === "pauze")
              ? <button className="tc-btn tc-btn-cardio tc-btn-lg" onClick={wisselPauze}><Play size={18} /> {bezig ? "Verder" : "Start"}</button>
              : <button className="tc-btn tc-btn-ghost tc-btn-lg" onClick={wisselPauze}><Pause size={18} /> Pauze</button>}
            {bezig && blok?.stap && (
              <button className="tc-btn tc-btn-ghost tc-btn-lg" onClick={() => { ride.endTest(); redraw((n) => n + 1); }}>Ik kan niet meer</button>
            )}
            {!test && <><button className="tc-btn tc-btn-ghost tc-btn-lg" aria-label="Lichter" onClick={() => pasAan(-5)}><Minus size={18} /> 5{ride.segments ? "%" : " W"}</button>
            <button className="tc-btn tc-btn-ghost tc-btn-lg" aria-label="Zwaarder" onClick={() => pasAan(5)}><Plus size={18} /> 5{ride.segments ? "%" : " W"}</button></>}
            {bezig && blok && !test && <button className="tc-btn tc-btn-ghost tc-btn-lg" onClick={slaOver}><SkipForward size={18} /> Volgend blok</button>}
            {bezig && <button className="tc-btn tc-btn-ghost tc-btn-lg" onClick={() => { ride.pause(); setStoppen(true); }}><Square size={16} /> Stop</button>}
          </div>
          <p className="tc-import-help">Verbonden met {trainer.current.name}{hartslag && ` en ${hartslag}`}.</p>
        </>
      )}
      {knoppen && (
        <p className="tc-import-help">
          Zwift Click: {!test && <><strong>+</strong> zwaarder, <strong>B</strong> of <strong>−</strong> lichter, </>}<strong>A</strong> pauze en verder{ride.segments && !test && <>, <strong>Y</strong> volgend blok</>}.
        </p>
      )}
      <div className="tc-actionbar" style={{ gap: 8, flexWrap: "wrap" }}>
        {!hartslag && ride.current("hr", now) === null && (
          <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={verbindHartslag}><HeartPulse size={14} /> Hartslagmeter koppelen</button>
        )}
        {!knoppen && (
          <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={verbindKnoppen}
            title="Druk eerst op een knop van de rechter Click, dan wordt hij wakker"><Gamepad2 size={14} /> Zwift Click koppelen</button>
        )}
      </div>
      {!knoppen && <p className="tc-import-help">Zwift Click V2: druk eerst op een knop van de rechter, dan verschijnt hij in de lijst.</p>}
    </Venster>
  );
}

function Venster({ naam, onClose, children }) {
  return (
    <div className="tc-detail-overlay" role="dialog" aria-modal="true" aria-label={naam}>
      <div className="tc-detail-panel">
        <div className="tc-detail-head">
          <h2 className="tc-title">{naam}</h2>
          {onClose && <button className="tc-icon-btn" onClick={onClose} aria-label="Sluiten"><X size={18} /></button>}
        </div>
        {children}
      </div>
    </div>
  );
}

function Cijfer({ label, waarde, eenheid, gemiddeld }) {
  return (
    <div className="tc-detail-stat">
      <span className="tc-detail-stat-label">{label}</span>
      <span className="tc-detail-stat-value">{waarde}{eenheid && <span className="tc-detail-stat-unit"> {eenheid}</span>}</span>
      {gemiddeld !== undefined && <span className="tc-erg-avg">gem. <strong className="tc-mono">{gemiddeld ?? "–"}</strong></span>}
    </div>
  );
}

function GeenBluetooth({ reden }) {
  if (reden === "onveilig") {
    return (
      <>
        <p>Je browser geeft bluetooth alleen vrij op een beveiligd adres, en deze app draait op gewoon http. Dat zet je op dit apparaat één keer goed:</p>
        <ol className="tc-erg-steps">
          <li>Open in een nieuw tabblad <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code> (in Edge: <code>edge://</code> in plaats van <code>chrome://</code>).</li>
          <li>Vul in het tekstvak <code>{window.location.origin}</code> in.</li>
          <li>Zet de keuze ernaast op <strong>Enabled</strong> en herstart de browser met de knop onderin.</li>
        </ol>
        <p className="tc-import-help">Dit geldt alleen voor dit ene adres. Vul er geen andere adressen in.</p>
      </>
    );
  }
  return (
    <p>Deze browser kan geen bluetoothapparaten aansturen. Gebruik Chrome of Edge op Android, Windows, een Mac of een Chromebook. Op een iPhone of iPad kan het niet met Safari of Chrome.</p>
  );
}
