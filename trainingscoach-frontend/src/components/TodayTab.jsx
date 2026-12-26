import { useState, useEffect, useMemo } from "react";
import { Activity, Bike, Check, ChevronRight, Dumbbell, Footprints, Loader2, Minus, RefreshCw, Sparkles } from "lucide-react";
import * as api from "../api/client";
import { useGarmin } from "../lib/useGarmin";
import { herstelOverzicht, minutenAlsDuur, slaapOverzicht } from "../lib/recovery";
import { krachtBezig } from "../lib/krachtsessie";
import { KLEUR, kleurVan } from "../lib/kleuren";
import { todayStr, formatDateNL, daysUntil, computeForm, baseSportOf, formatPace } from "../lib/calculations";
import { gewichtTekst, komma, metTeken, vormNaam } from "../lib/uiHelpers";
import SportDetail from "./SportDetail";
import RpeKeuze from "./shared/RpeKeuze";
import { adviesPunten, eersteZinnen, weekVergelijking } from "../lib/adviesPunten";
import {
  dagenRust, dagenTussen, duur, getal, getild, krachtNaam, krachtVergelijking, laatsteTraining, langsteSinds,
  maandagVan, perSport, plusDagen, routePunten, sportVan, wanneer, weekritme,
} from "../lib/dashboard";
import Uitleg from "./shared/Uitleg";

/**
 * Vandaag: het scherm waar de app opent.
 *
 * Eén blik op alles: wat je vandaag doet, hoe je ervoor staat, en hoe de week
 * loopt. Elke tegel is het begin van een ander scherm; erop tikken brengt je
 * naar het hele verhaal.
 */
const WEEKDAG_KORT = ["ma", "di", "wo", "do", "vr", "za", "zo"];
const dagNaam = (datum, opties) => new Date(datum + "T00:00:00").toLocaleDateString("nl-NL", opties);

export default function TodayTab({
  schema, cardioLogs, workoutLogs, events, coachHistory,
  onNavigate, onStartStrength, onStartTrainer, onOpenSession, onOpenKracht, onStravaImported, onOpgehaald,
}) {
  const vandaag = todayStr();
  const [plans, setPlans] = useState([]);
  const [pauze, setPauze] = useState(null);
  const [nachten, setNachten] = useState([]);
  const [vooruit, setVooruit] = useState(null);
  const [laden, setLaden] = useState(true);

  useEffect(() => {
    let weg = false;
    // Los van elkaar: valt de herstelopslag weg, dan moet de training van
    // vandaag er nog steeds staan, en andersom.
    Promise.allSettled([
      api.getPlannedRange(maandagVan(vandaag), plusDagen(vandaag, 14)),
      api.getWellnessLogs(40),
      api.getVormVooruit(),
    ]).then(([p, w, v]) => {
      if (weg) return;
      // Wat in een pauze valt hoef je vandaag niet te doen en heb je niet gemist.
      setPlans(p.status === "fulfilled" ? p.value.plans.filter((x) => !x.inPauze) : []);
      setPauze(p.status === "fulfilled" ? (p.value.pauzes || []).find((x) => x.van <= vandaag && x.tot >= vandaag) || null : null);
      setNachten(w.status === "fulfilled" ? w.value : []);
      setVooruit(v.status === "fulfilled" ? v.value : null);
      setLaden(false);
    });
    return () => { weg = true; };
    // Ook als er een training bij komt: die kan een sessie hebben afgevinkt.
  }, [vandaag, cardioLogs, workoutLogs]);

  const herstel = useMemo(() => herstelOverzicht(nachten), [nachten]);
  const vorm = useMemo(
    () => computeForm({ cardioLogs, workoutLogs, wellnessLogs: nachten, profiel: schema.profile, vandaag }),
    [cardioLogs, workoutLogs, nachten, schema.profile, vandaag]
  );

  const [sportPopup, setSportPopup] = useState(null);
  const laatste = useMemo(() => laatsteTraining(cardioLogs, workoutLogs), [cardioLogs, workoutLogs]);
  const evenement = (events || [])
    .filter((e) => daysUntil(e.date) >= 0)
    .sort((a, b) => (a.date > b.date ? 1 : -1))[0];

  return (
    <>
    <div className="tc-dash">
      <div className="tc-dash-col">
        <Kop {...{ vandaag, plans, pauze, herstel, laden, vorm, laatste, evenement, cardioLogs, workoutLogs,
          onNavigate, onStartStrength, onStartTrainer, onStravaImported, onOpgehaald, onRpe: onStravaImported }} />
        <div className="tc-dash-duo">
          <Slaap nachten={nachten} herstel={herstel} vandaag={vandaag} onClick={() => onNavigate("voortgang", "herstel")} />
          <PerSport {...{ cardioLogs, workoutLogs, vandaag }} onOpen={setSportPopup} onTitel={() => onNavigate("voortgang", "cardio")} />
        </div>
      </div>
      <div className="tc-dash-col">
        <Vorm vorm={vorm} rust={dagenRust(cardioLogs, workoutLogs, vandaag)} onClick={() => onNavigate("voortgang", "belasting")} />
        <LaatsteTraining key={laatste?.log.id} training={laatste} {...{ cardioLogs, workoutLogs }} onOpen={laatste?.sport === "Kracht" ? onOpenKracht : onOpenSession}
          onTitel={() => onNavigate("voortgang", laatste.sport === "Kracht" ? "kracht" : "cardio")} />
      </div>
      <div className="tc-dash-col">
        {!laden && (
          <Advies coach={coachHistory?.[0]} onNavigate={onNavigate} punten={adviesPunten({
            vandaag, herstel, vorm, vooruit, pauze, plans, workoutLogs, cardioLogs, evenement, krachtInSchema: schema.days?.length > 0,
          })} />
        )}
        <Weekritme {...{ plans, cardioLogs, workoutLogs, vandaag, onOpenSession, onOpenKracht }} onPlanning={() => onNavigate("planning")} />
      </div>
    </div>
    <Uitleg begrippen={["vorm", "fitheid", "vermoeidheid", "herstelpunten", "normaal", "nachthartslag", "hrv", "slaapscore", "slaapfasen", "vorigeKeer", "rpe"]}>
      <p>Het advies komt uit vaste regels over je herstel, planning en doelen. Alleen het blokje "Coach" is geschreven door de AI-coach.</p>
    </Uitleg>
    {/* Buiten .tc-dash: daar gelden de volgorde en knopstijlen van de tegels. */}
    {sportPopup && (
      <SportDetail {...sportPopup} {...{ cardioLogs, workoutLogs, vandaag, onOpenSession, onOpenKracht }} onClose={() => setSportPopup(null)} />
    )}
    </>
  );
}

/**
 * Met `onClick` is de hele tegel een knop. Staat er in de tegel zelf iets om op
 * te tikken, of gaat de titel ergens anders heen, geef dan `onTitel`: die maakt
 * van de titel een eigen knop, met een eventuele `onClick` als vlak eronder.
 */
function Tegel({ kleur, titel, rechts, onClick, onTitel, label, className = "", children }) {
  const Element = onClick && !onTitel ? "button" : "section";
  return (
    <Element className={`tc-tile tc-tile-${kleur} ${className}`} onClick={onTitel ? undefined : onClick} aria-label={onTitel ? titel : label || titel}>
      {onTitel && onClick && <button className="tc-tile-vlak" onClick={onClick} aria-label={label} />}
      <span className="tc-tile-head">
        {onTitel
          ? <button className="tc-tile-title tc-tile-link" onClick={onTitel}>{titel}<ChevronRight size={15} aria-hidden="true" /></button>
          : <span className="tc-tile-title tc-tile-pijl">{titel}{onClick && <ChevronRight size={15} aria-hidden="true" />}</span>}
        {typeof rechts === "string" ? <span className="tc-tile-chip">{rechts}</span> : rechts}
      </span>
      {children}
    </Element>
  );
}

/* ---------------------------------- kop ---------------------------------- */

const LANGSTE = { Fietsen: "langste rit", Hardlopen: "langste loop", Wandelen: "langste wandeling", Zwemmen: "langste zwemtraining" };
const naamVan = (plan) => (plan.discipline === "kracht" ? krachtNaam(plan.type) : plan.type);

/** De ene zin van vandaag. De belangrijkste reden wint: eerst je lijf, dan je plan. */
function kopregel({ vandaag, sessies, pauze, herstel, vorm, laatste, cardioLogs, volgende }) {
  const signaal = herstel?.datum >= plusDagen(vandaag, -1) ? herstel.signalen[0] : null;
  if (pauze) return ["Je hebt pauze.", `Tot en met ${dagNaam(pauze.tot, { weekday: "long", day: "numeric", month: "long" })}`];
  if (signaal) return ["Doe vandaag rustig aan.", `${signaal.label} ${signaal.verschil}`];
  if (vorm?.totaal < -30) return ["Doe vandaag rustig aan.", `Je vorm is ${metTeken(vorm.totaal)}`];
  const open = sessies.find((s) => s.status === "gepland");
  if (open) return ["Vandaag op het programma:", open.naam];
  if (sessies.some((s) => s.status === "gedaan")) return ["Goed bezig.", "Training van vandaag gedaan"];
  if (LANGSTE[laatste?.sport] && dagenTussen(laatste.date, vandaag) < 7) {
    const sinds = langsteSinds(cardioLogs, laatste.log);
    if (sinds >= 60) return [`Je ${LANGSTE[laatste.sport]} in maanden.`, `${getal(laatste.log.distance_km, 1)} km ${wanneer(laatste.date, vandaag)}`];
  }
  return ["Vandaag rust.", volgende ? `${dagNaam(volgende.date, { weekday: "long" })} weer ${naamVan(volgende)}` : "Niets gepland"];
}

function Kop({
  vandaag, plans, pauze, herstel, laden, vorm, laatste, evenement, cardioLogs, workoutLogs,
  onNavigate, onStartStrength, onStartTrainer, onStravaImported, onOpgehaald, onRpe,
}) {
  const zonderRpe = ritZonderRpe(cardioLogs, vandaag);
  const sessies = weekritme(plans, cardioLogs, workoutLogs, vandaag).find((d) => d.datum === vandaag).sessies;
  const open = sessies.filter((s) => s.status === "gepland").map((s) => plans.find((p) => p.id === s.id));
  const volgende = plans.filter((p) => p.status === "gepland" && p.date > vandaag).sort((a, b) => (a.date > b.date ? 1 : -1))[0];
  const voorstellen = plans.filter((p) => p.status === "voorgesteld").length;
  const [zin, accent] = laden ? ["Vandaag", ""] : kopregel({ vandaag, sessies, pauze, herstel, vorm, laatste, cardioLogs, volgende });

  return (
    <header className="tc-dash-kop">
      <p className="tc-dash-datum">
        {dagNaam(vandaag, { weekday: "long", day: "numeric", month: "short" })}
        {evenement && (
          <> · <button className="tc-dash-link" onClick={() => onNavigate("instellingen", "evenementen")}>
            {daysUntil(evenement.date) === 0 ? `vandaag ${evenement.name}` : `nog ${daysUntil(evenement.date)} dagen tot ${evenement.name}`}
          </button></>
        )}
      </p>
      <h1>{zin}{accent && <em>{accent}</em>}</h1>
      <p className="tc-dash-sub">
        {laden && <><Loader2 className="spin" size={14} /> Laden… </>}
        {vorm && `Je vorm is ${vormNaam(vorm.totaal)}. `}
        {!laden && (volgende
          ? `Volgende training: ${naamVan(volgende)}, ${dagNaam(volgende.date, { weekday: "long", day: "numeric", month: "short" })}.`
          : "Er staat nog niets gepland voor de komende twee weken.")}
      </p>

      {open.map((p) => {
        const kracht = p.discipline === "kracht";
        const doelen = kracht && Array.isArray(p.krachtDoelen) ? p.krachtDoelen : null;
        return (
          <div className="tc-dash-sessie" key={p.id}>
            <div>
              <strong>{naamVan(p)}</strong>
              {p.description && <p>{p.description}</p>}
              {doelen && <p>{doelen.map((d) => `${d.naam}${d.gewichtKg != null ? ` ${gewichtTekst(d.gewichtKg)}` : ""}`).join(" · ")}</p>}
            </div>
            {kracht && <button className="tc-dash-knop" onClick={onStartStrength}>{krachtBezig() ? "Verder met je training" : "Start training"}</button>}
            {!kracht && p.structuur && baseSportOf(p.type) === "Fietsen" && (
              <button className="tc-dash-knop" onClick={() => onStartTrainer(p)}>Start op de trainer</button>
            )}
          </div>
        );
      })}

      {zonderRpe && (
        <div className="tc-dash-sessie">
          <RpeKeuze key={zonderRpe.id} sessieId={zonderRpe.id} waarde={null}
            vraag={`Hoe zwaar voelde ${zonderRpe.type.toLowerCase()} ${wanneer(zonderRpe.date, vandaag)}?`} onBewaard={onRpe} />
        </div>
      )}

      {voorstellen > 0 && (
        <button className="tc-dash-link" onClick={() => onNavigate("planning")}>
          {voorstellen} voorstel{voorstellen === 1 ? "" : "len"} van de coach {voorstellen === 1 ? "wacht" : "wachten"} op je <ChevronRight size={14} aria-hidden="true" />
        </button>
      )}
      <div className="tc-dash-verversen">
        <Verversen onImported={onStravaImported} onOpgehaald={onOpgehaald} />
      </div>
    </header>
  );
}

/** De laatste cardio van vandaag of gisteren, als je nog niet zei hoe zwaar die was. */
function ritZonderRpe(cardioLogs, vandaag) {
  const laatste = cardioLogs.filter((c) => c.date <= vandaag).sort((a, b) => (a.date > b.date ? -1 : 1))[0];
  return laatste && laatste.date >= plusDagen(vandaag, -1) && laatste.rpe == null ? laatste : null;
}

const klok = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });

/**
 * Eén knop voor alles van buiten. Je trainingen komen via Strava en je nacht en
 * krachthartslag via Garmin; welke van de twee je nodig hebt hoef je niet te weten.
 * Garmin doet alleen mee als het script op de server langskomt.
 */
function Verversen({ onImported, onOpgehaald }) {
  const [gekoppeld, setGekoppeld] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [strava, setStrava] = useState("");
  const [geklikt, setGeklikt] = useState(false);
  const { status, loopt, fout, haalOp } = useGarmin(onOpgehaald);
  useEffect(() => { api.getStravaStatus().then((s) => setGekoppeld(s.connected), () => {}); }, []);

  async function haalStrava() {
    setBezig(true);
    setStrava("Trainingen ophalen uit Strava…");
    try {
      const r = await api.syncStrava(20);
      await onImported();
      const nieuw = r.imported === 0 ? "geen nieuwe trainingen" : `${r.imported} nieuwe training${r.imported === 1 ? "" : "en"}`;
      setStrava(`Strava om ${klok(Date.now())}: ${nieuw}${r.failed ? `, ${r.failed} mislukt` : ""}.`);
    } catch (err) {
      setStrava(`Strava verversen mislukt: ${err.message}`);
    }
    setBezig(false);
  }

  if (!gekoppeld && !status?.actief) return null;
  let garmin = fout && `Garmin verversen mislukt: ${fout}`;
  if (!garmin && geklikt && status?.actief) {
    if (loopt) garmin = status.bezig ? "Slaap en hartslag ophalen uit Garmin…" : "Garmin begint binnen een minuut.";
    else garmin = status.gelukt ? `Garmin om ${klok(status.klaarAt)}: slaap en hartslag bijgewerkt.` : `Garmin verversen mislukt: ${status.melding}`;
  }
  // Garmin doet er een minuut over; ondertussen mag je Strava gewoon nog eens proberen.
  const dicht = bezig || (loopt && !gekoppeld);
  return (
    <>
      <button className="tc-dash-knop" disabled={dicht} onClick={() => {
        if (gekoppeld) haalStrava();
        if (status?.actief && !loopt) { haalOp(); setGeklikt(true); }
      }}>
        <RefreshCw size={15} className={bezig || loopt ? "spin" : ""} /> Verversen
      </button>
      <span role="status">{strava}{strava && garmin ? " " : ""}{garmin}</span>
    </>
  );
}

/* --------------------------------- tegels -------------------------------- */

/** Waar de punten voor herstel vandaan komen: "Herstel: slaap 0, HRV −3". */
function herstelTekst(herstel) {
  if (!herstel) return "Er is geen recente nacht gemeten, dus herstel telt nu niet mee.";
  return `Herstel: ${herstel.onderdelen.map((o) => `${o.naam} ${metTeken(o.punten)}`).join(", ")}.`;
}

function rustTekst(rust) {
  if (rust === null) return "";
  if (rust === 0) return "Je hebt vandaag getraind. ";
  return rust === 1 ? "Je laatste training was gisteren. " : `Je laatste training is ${rust} dagen geleden. `;
}

function Vorm({ vorm, rust, onClick }) {
  if (!vorm) {
    return (
      <Tegel kleur="rood" titel="Vorm">
        <p className="tc-tile-tekst">Hier komt je vorm te staan zodra er een krachttraining is met duur en RPE, of een rit met vermogen of hartslag. Voor ritten moet je FTP of maximale hartslag ingevuld zijn.</p>
      </Tegel>
    );
  }
  const { ctl, herstel, totaal } = vorm;
  // De drie vakjes zijn een som. Vermoeid volgt uit de rest, zodat afronden hem nooit laat mislopen.
  const fit = Math.round(ctl);
  const punten = Math.round(herstel?.punten ?? 0);
  const vermoeid = fit + punten - Math.round(totaal);
  // Van -40 (links) tot +20 (rechts); wat erbuiten valt blijft aan de rand staan.
  const hoek = (v) => Math.PI * (1 - (Math.min(20, Math.max(-40, v)) + 40) / 60);
  const punt = (v, r = 42) => [50 + r * Math.cos(hoek(v)), 50 - r * Math.sin(hoek(v))];
  const boog = (van, tot) => `M${punt(van).join(" ")}A42 42 0 0 1 ${punt(tot).join(" ")}`;
  const [x, y] = punt(totaal);
  const vergelijking = weekVergelijking(vorm.reeks);
  return (
    <Tegel kleur="rood" titel="Vorm" rechts={vormNaam(totaal)} onClick={onClick}
      label={`Vorm ${Math.round(totaal)}, ${vormNaam(totaal)}: open de belasting`}>
      <span className="tc-vorm">
        <span>
          <span className="tc-tile-groot">{metTeken(totaal)}</span>
        </span>
        <span className="tc-vorm-meter">
          <svg viewBox="0 0 100 56" aria-hidden="true">
            {/* De grenzen zijn die van vormNaam; de spleet ertussen is de tegel zelf. */}
            {[[-40, -30.8, 0.35], [-29.2, -10.8, 0.6], [-9.2, 4.2, 0.95], [5.8, 20, 0.6]].map(([a, b, o]) => (
              <path key={a} d={boog(a, b)} fill="none" stroke="#fff" strokeOpacity={o} strokeWidth="7" />
            ))}
            <circle cx={x} cy={y} r="6" fill="#fff" stroke="#a5253a" strokeWidth="2.5" />
          </svg>
          <span className="tc-vorm-schaal"><span>zwaar</span><span>fris</span></span>
        </span>
      </span>
      <span className="tc-vorm-drie">
        <span><strong>{fit}</strong>fitheid</span>
        <span><strong>−{vermoeid}</strong>vermoeid</span>
        <span><strong>{herstel ? metTeken(punten) : "–"}</strong>herstel</span>
      </span>
      <span className="tc-tile-tekst">{herstelTekst(herstel)}</span>
      <span className="tc-tile-tekst">{rustTekst(rust)}{vergelijking}</span>
    </Tegel>
  );
}

const FASEKLEUR = { diep: KLEUR.blauw, licht: KLEUR.teal, REM: KLEUR.paars, wakker: KLEUR.oranje };

/** Hoe je sliep, naast hoe je gewoonlijk slaapt. */
function Slaap({ nachten, herstel, vandaag, onClick }) {
  const s = useMemo(() => slaapOverzicht(nachten), [nachten]);
  if (!s) {
    return (
      <Tegel kleur="navy" titel="Slaap" onClick={onClick}>
        <span className="tc-tile-tekst">Nog geen nachten gemeten. Ze komen vanzelf binnen via Garmin, of je vult ze zelf in bij Herstel.</span>
      </Tegel>
    );
  }
  const verschil = s.normaal === null ? null : s.minuten - s.normaal;
  const totaal = s.fasen.reduce((som, f) => som + f.minuten, 0);
  // Dezelfde metingen als bij Herstel, zodat beide schermen hetzelfde zeggen.
  // Alleen van dezelfde nacht; een oude waarde hoort hier niet naast.
  const vakjes = (herstel?.tegels || []).filter((t) => t.id !== "slaap" && t.datum === s.datum).map((t) => ({
    naam: t.id === "hrv" ? t.label : t.label.toLowerCase(),
    waarde: t.waarde,
    tegen: t.waarde === t.normaal ? "gelijk aan normaal" : `${metTeken(t.waarde - t.normaal)}, normaal ${t.normaal}`,
  }));
  return (
    <Tegel kleur="navy" titel="Slaap" onClick={onClick}
      rechts={s.datum === vandaag ? "vannacht" : dagNaam(s.datum, { weekday: "short", day: "numeric", month: "short" })}
      label={`Slaap: ${minutenAlsDuur(s.minuten)}${s.normaal ? `, normaal ${minutenAlsDuur(s.normaal)}` : ""}. Open je herstel.`}>
      <span className="tc-slaap-kop">
        <span className="tc-tile-groot">{minutenAlsDuur(s.minuten)}</span>
        {verschil !== null && (
          <span className="tc-tile-tekst">
            {Math.abs(verschil) < 10 ? "Net zoveel als" : `${minutenAlsDuur(Math.abs(verschil))} ${verschil > 0 ? "langer" : "korter"} dan`} je normaal slaapt ({minutenAlsDuur(s.normaal)})
          </span>
        )}
      </span>
      {totaal > 0 && (
        <span>
          <span className="tc-fasen" aria-hidden="true">{s.fasen.map((f) => <i key={f.naam} style={{ flexGrow: f.minuten, background: FASEKLEUR[f.naam] }} />)}</span>
          <span className="tc-fasenamen">
            {s.fasen.map((f) => <span key={f.naam}><i style={{ background: FASEKLEUR[f.naam] }} />{f.naam} <strong>{minutenAlsDuur(f.minuten)}</strong></span>)}
          </span>
        </span>
      )}
      {vakjes.length > 0 && <span className="tc-vorm-drie">{vakjes.map((v) => <span key={v.naam}><strong>{v.waarde}</strong>{v.naam}<em>{v.tegen}</em></span>)}</span>}
    </Tegel>
  );
}

const SPORTICOON = { Fietsen: Bike, Wandelen: Footprints, Hardlopen: Footprints, Kracht: Dumbbell };

/** De snelheid zoals die sport hem noemt: lopers denken in minuten per kilometer. */
function tempoTekst(sport, log) {
  if (!log.distance_km || !log.duration_min) return null;
  if (sport === "Hardlopen") return `${formatPace((log.duration_min * 60) / log.distance_km)} per km`;
  return sport === "Zwemmen" ? null : `${getal(log.distance_km / (log.duration_min / 60), 1)} km/u`;
}

/** Eén oefening naast de vorige keer dat je hem deed. */
function Oefening({ naam, kg, herh, verschil, eenheid }) {
  const teken = verschil > 0 ? "+" : "−";
  return (
    <span>
      <span>{naam}</span>
      <strong>{kg ? `${gewichtTekst(kg)} × ${herh}` : `${herh} herh.`}</strong>
      <em className={verschil > 0 ? "op" : ""}>
        {verschil === null ? "eerste keer" : verschil === 0 ? "gelijk" : `${teken}${komma(Math.abs(verschil))} ${eenheid}`}
      </em>
    </span>
  );
}

/** "3 beter, 4 gelijk en 2 lichter dan de vorige keer" */
function krachtTekst(oefeningen) {
  const tel = (f) => oefeningen.filter((o) => o.verschil !== null && f(o.verschil)).length;
  const delen = [[tel((v) => v > 0), "beter"], [tel((v) => v === 0), "gelijk"], [tel((v) => v < 0), "lichter"]]
    .filter(([n]) => n).map(([n, woord]) => `${n} ${woord}`);
  if (!delen.length) return "Er is nog geen vorige keer om mee te vergelijken.";
  return `${delen.length > 1 ? `${delen.slice(0, -1).join(", ")} en ${delen.at(-1)}` : delen[0]}, vergeleken met de vorige keer.`;
}

function LaatsteTraining({ training, cardioLogs, workoutLogs, onOpen, onTitel }) {
  const [detail, setDetail] = useState(null);
  const { log, sport } = training || {};
  const kracht = sport === "Kracht";
  useEffect(() => {
    if (!log || kracht) return;
    let weg = false;
    api.getCardioProfile(log.id).then((d) => { if (!weg) setDetail(d); }, () => {});
    return () => { weg = true; };
  }, [log?.id]);

  if (!training) return <Tegel kleur="teal" titel="Laatste training"><p className="tc-tile-tekst">Nog geen trainingen.</p></Tegel>;
  const route = routePunten(detail?.route);
  // Binnen is er geen route. Dan het verloop van de sessie zelf.
  const verloop = !route && (detail?.profile || []).map((p) => p.gemVermogen ?? p.gemHartslag).filter((v) => v != null);
  const eerder = kracht ? [] : cardioLogs.filter((c) => c.id !== log.id && sportVan(c.type) === sport && c.date <= log.date)
    .sort((a, b) => (a.date > b.date ? -1 : 1)).slice(0, 4);
  const oefeningen = kracht ? krachtVergelijking(log, workoutLogs) : [];
  const sets = kracht ? (log.exercises || []).reduce((s, e) => s + (e.sets?.length || 0), 0) : 0;
  const Icoon = SPORTICOON[sport] || Activity;
  const feiten = (kracht
    ? [log.durationMin ? `${sets} sets` : null, getild(log) ? `${getal(getild(log))} kg getild` : null, log.rpe ? `RPE ${getal(log.rpe)}` : null]
    : [
      log.distance_km ? duur(log.duration_min || 0) : null, tempoTekst(sport, log),
      log.avg_power ? `${log.avg_power} W` : null, log.avg_hr ? `${log.avg_hr} bpm` : null,
    ]).filter(Boolean);
  const groot = kracht
    ? (log.durationMin ? duur(log.durationMin) : <>{sets}<small>sets</small></>)
    : log.distance_km ? <>{getal(log.distance_km, 1)}<small>km</small></> : duur(log.duration_min || 0);
  return (
    <Tegel kleur="teal" className="tc-tile-groei" titel={`Laatst: ${sport.toLowerCase()}`} rechts={dagNaam(log.date, { weekday: "short", day: "numeric", month: "short" })}
      onTitel={onTitel} onClick={() => onOpen(log.id)} label={`Laatste training, ${sport} ${formatDateNL(log.date)}: open de details`}>
      <span>
        <span className="tc-tile-groot">{groot}</span>
        <span className="tc-tile-tekst">{feiten.map((f) => f.replace(/ /g, "\u00a0")).join(" · ")}</span>
        {oefeningen.length > 0 && <span className="tc-tile-tekst">{krachtTekst(oefeningen)}</span>}
      </span>
      {!kracht && (
        <span className="tc-rit-beeld">
          {route && (
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <polyline points={route.map((p) => p.join(",")).join(" ")} fill="none" stroke="#c5f2ee" strokeWidth="2" strokeLinejoin="round" />
              <circle cx={route[0][0]} cy={route[0][1]} r="3" fill="#ffb37a" />
            </svg>
          )}
          {verloop?.length > 2 && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polyline points={verloop.map((v, i) => `${(i / (verloop.length - 1)) * 100},${95 - (v / Math.max(...verloop)) * 85}`).join(" ")}
                fill="none" stroke="#c5f2ee" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
          {!route && !(verloop?.length > 2) && <Icoon size={44} strokeWidth={1.2} aria-hidden="true" />}
        </span>
      )}
      {eerder.length > 0 && (
        <span className="tc-oefeningen tc-eerder">
          <small>De keren ervoor</small>
          {eerder.map((c) => (
            <span key={c.id}>
              <span>{dagNaam(c.date, { weekday: "short", day: "numeric", month: "short" })}</span>
              <strong>{c.distance_km ? `${getal(c.distance_km, 1)} km` : duur(c.duration_min || 0)}</strong>
              <em>{tempoTekst(sport, c) || (c.avg_power ? `${c.avg_power} W` : c.avg_hr ? `${c.avg_hr} bpm` : "")}</em>
            </span>
          ))}
        </span>
      )}
      {oefeningen.length > 0 && (
        <span className="tc-oefeningen">
          {oefeningen.map((o, i) => <Oefening key={i} {...o} />)}
        </span>
      )}
    </Tegel>
  );
}

const PERIODES = [
  [7, "laatste 7 dagen"], [14, "laatste 14 dagen"], [28, "laatste 28 dagen"], [90, "laatste 90 dagen"], [365, "laatste jaar"],
];
const PERIODE_KEY = "tc-sport-periode";

/** De gekozen periode, ook na opnieuw openen. Zonder opslag gewoon 28 dagen. */
function bewaardePeriode() {
  try {
    const dagen = Number(localStorage.getItem(PERIODE_KEY));
    return PERIODES.some(([d]) => d === dagen) ? dagen : 28;
  } catch { return 28; }
}

/** Een stuk van de ring, van `a` tot `b` als deel van de hele cirkel, met de klok mee vanaf boven. */
function ringBoog(a, b) {
  const punt = (d) => `${50 + 40 * Math.sin(2 * Math.PI * d)} ${50 - 40 * Math.cos(2 * Math.PI * d)}`;
  return `M${punt(a)}A40 40 0 ${b - a > 0.5 ? 1 : 0} 1 ${punt(b)}`;
}

/**
 * Elke sport in zijn eigen maat: kilometers, of bij kracht wat je in totaal tilde.
 * Een sport opent zijn trainingen in een pop-up, het midden van de ring alles.
 */
function PerSport({ cardioLogs, workoutLogs, vandaag, onTitel, onOpen }) {
  const [dagen, setDagen] = useState(bewaardePeriode);
  const sporten = useMemo(() => perSport(cardioLogs, workoutLogs, vandaag, dagen), [cardioLogs, workoutLogs, vandaag, dagen]);
  const totaal = sporten.reduce((s, x) => s + x.aantal, 0);
  // Zonder sport opent hij alles.
  const open = (sport = null) => onOpen({ begin: sport, sporten, dagen, periode: PERIODES.find(([d]) => d === dagen)[1].replace(/^l/, "L") });
  let begin = 0;
  function kies(e) {
    const gekozen = Number(e.target.value);
    setDagen(gekozen);
    try { localStorage.setItem(PERIODE_KEY, String(gekozen)); } catch { /* geen opslag */ }
  }
  const keuze = (
    <select className="tc-tile-chip tc-tile-keuze" aria-label="Periode" value={dagen} onChange={kies}>
      {PERIODES.map(([d, naam]) => <option key={d} value={d}>{naam}</option>)}
    </select>
  );
  return (
    <Tegel kleur="navy" titel="Trainingen per sport" onTitel={onTitel} rechts={keuze} className="tc-tile-groei">
      <div className="tc-sport">
        <div className="tc-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="11" />
            {/* Met de muis; de lijst ernaast heeft dezelfde knoppen voor toetsenbord en schermlezer. */}
            {sporten.map((s) => {
              const deel = s.aantal / totaal;
              const stijl = { className: "tc-ring-deel", fill: "none", stroke: kleurVan(s.sport), strokeWidth: 11, onClick: () => open(s.sport) };
              // Een boog van een hele cirkel begint en eindigt op hetzelfde punt en tekent dus niets.
              const stuk = sporten.length === 1
                ? <circle key={s.sport} cx="50" cy="50" r="40" {...stijl} />
                : <path key={s.sport} d={ringBoog(begin, begin + deel - 0.0064)} {...stijl} />;
              begin += deel;
              return stuk;
            })}
          </svg>
          <button className="tc-ring-midden" title="Bekijk alle trainingen" disabled={!totaal} onClick={() => open()}>
            <strong>{totaal}</strong>{totaal === 1 ? "training" : "trainingen"}
          </button>
        </div>
        <ul className="tc-sportlijst">
          {sporten.map((s) => (
            <li key={s.sport}>
              <button className="tc-sportknop" style={{ borderColor: kleurVan(s.sport) }} onClick={() => open(s.sport)}>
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
    </Tegel>
  );
}

/** Tik op een training die je deed voor de analyse; wat nog komt of niet doorging opent de planning. */
function Weekritme({ plans, cardioLogs, workoutLogs, vandaag, onOpenSession, onOpenKracht, onPlanning }) {
  const dagen = weekritme(plans, cardioLogs, workoutLogs, vandaag);
  const gepland = dagen.flatMap((d) => d.sessies).filter((s) => s.gepland);
  const hierna = dagen.find((d) => d.datum > vandaag && d.sessies.some((s) => s.status === "gepland"))?.datum;
  return (
    <Tegel kleur="leisteen" titel="Ritme van deze week" className="tc-tile-groei" onTitel={onPlanning}
      rechts={gepland.length ? `${gepland.filter((s) => s.status === "gedaan").length} van ${gepland.length} gedaan` : "niets gepland"}>
      <span className="tc-ritme">
        {dagen.map((d, i) => (
          <span key={d.datum} className={"tc-ritme-dag" + (d.datum === vandaag ? " nu" : d.datum === hierna ? " hierna" : "")}>
            <span className="tc-ritme-naam">{WEEKDAG_KORT[i]} {Number(d.datum.slice(8))}</span>
            <span className="tc-ritme-sessies">
              {d.sessies.length === 0 && <span className="tc-ritme-rust">{d.datum < vandaag ? "Geen training" : "Rust"}</span>}
              {d.sessies.map((s) => (
                <button key={s.id} className="tc-ritme-sessie"
                  onClick={() => (s.status === "gedaan" && s.logId ? (s.kracht ? onOpenKracht : onOpenSession)(s.logId) : onPlanning())}>
                  <i className={`tc-ritme-stip ${s.status}`}>
                    {s.status === "gedaan" && <Check size={11} strokeWidth={3} />}
                    {s.status === "overgeslagen" && <Minus size={11} strokeWidth={3} />}
                  </i>
                  <span>
                    <strong>{s.naam}</strong>
                    <small>{s.status === "overgeslagen" ? "overgeslagen" : s.uitleg}</small>
                    <span className="tc-sr">{s.status}</span>
                  </span>
                </button>
              ))}
            </span>
            {(d.datum === vandaag || d.datum === hierna) && <span className="tc-ritme-merk">{d.datum === vandaag ? "vandaag" : "hierna"}</span>}
          </span>
        ))}
      </span>
    </Tegel>
  );
}

/** Wat er vandaag uitspringt, en daaronder het laatste woord van de coach. */
function Advies({ punten, coach, onNavigate }) {
  const coachTekst = coach?.analyse || coach?.rawFeedback;
  return (
    <Tegel kleur="oranje" titel="Advies" onTitel={() => onNavigate("coach")}>
      <div className="tc-advies">
        {punten.map((p) => (
          <button key={p.id} onClick={() => onNavigate(...p.naar)}>
            <span>{p.tekst}</span><ChevronRight size={15} aria-hidden="true" />
          </button>
        ))}
        <button className="tc-advies-coach" onClick={() => onNavigate("coach")}>
          <span>
            <strong><Sparkles size={13} aria-hidden="true" /> Coach{coach && `, ${dagNaam(coach.date.slice(0, 10), { day: "numeric", month: "long" })}`}</strong>
            <span className="tc-advies-tekst">{coachTekst ? eersteZinnen(coachTekst) : "Nog geen advies gevraagd. Vraag de coach om mee te kijken."}</span>
          </span>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
    </Tegel>
  );
}
