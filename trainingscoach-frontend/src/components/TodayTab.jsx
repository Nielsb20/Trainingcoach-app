import { useState, useEffect, useMemo } from "react";
import { Bike, Check, ChevronRight, Dumbbell, Loader2, Minus, Moon, RefreshCw, Sparkles } from "lucide-react";
import * as api from "../api/client";
import { useGarmin } from "../lib/useGarmin";
import { herstelOverzicht } from "../lib/recovery";
import { krachtBezig } from "../lib/krachtsessie";
import { kleurVan } from "../lib/kleuren";
import { todayStr, formatDateNL, daysUntil, computeForm, baseSportOf } from "../lib/calculations";
import { gewichtTekst, metTeken, vormNaam } from "../lib/uiHelpers";
import RpeKeuze from "./shared/RpeKeuze";
import {
  afstandVan, belastingPerDag, dagenRust, dagenTussen, duur, fietsweken, getal, laatsteRit, langsteRit, langsteSinds,
  maandagVan, perSport, plusDagen, routePunten, wanneer, weekritme,
} from "../lib/dashboard";

/**
 * Vandaag: het scherm waar de app opent.
 *
 * Eén blik op alles: wat je vandaag doet, hoe je ervoor staat, en hoe de week
 * loopt. Elke tegel is het begin van een ander scherm; erop tikken brengt je
 * naar het hele verhaal.
 */
const WEEKDAG_KORT = ["ma", "di", "wo", "do", "vr", "za", "zo"];
const dagKort = (datum) => `${Number(datum.slice(8))}/${Number(datum.slice(5, 7))}`;
const dagNaam = (datum, opties) => new Date(datum + "T00:00:00").toLocaleDateString("nl-NL", opties);

export default function TodayTab({
  schema, cardioLogs, workoutLogs, events, coachHistory,
  onNavigate, onStartStrength, onStartTrainer, onOpenSession, onStravaImported, onOpgehaald,
}) {
  const vandaag = todayStr();
  const [plans, setPlans] = useState([]);
  const [pauze, setPauze] = useState(null);
  const [nachten, setNachten] = useState([]);
  const [laden, setLaden] = useState(true);

  useEffect(() => {
    let weg = false;
    // Los van elkaar: valt de herstelopslag weg, dan moet de training van
    // vandaag er nog steeds staan, en andersom.
    Promise.allSettled([
      api.getPlannedRange(maandagVan(vandaag), plusDagen(vandaag, 14)),
      api.getWellnessLogs(40),
    ]).then(([p, w]) => {
      if (weg) return;
      // Wat in een pauze valt hoef je vandaag niet te doen en heb je niet gemist.
      setPlans(p.status === "fulfilled" ? p.value.plans.filter((x) => !x.inPauze) : []);
      setPauze(p.status === "fulfilled" ? (p.value.pauzes || []).find((x) => x.van <= vandaag && x.tot >= vandaag) || null : null);
      setNachten(w.status === "fulfilled" ? w.value : []);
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

  const rit = useMemo(() => laatsteRit(cardioLogs), [cardioLogs]);
  const evenement = (events || [])
    .filter((e) => daysUntil(e.date) >= 0)
    .sort((a, b) => (a.date > b.date ? 1 : -1))[0];

  return (
    <div className="tc-dash">
      <div className="tc-dash-col">
        <Kop {...{ vandaag, plans, pauze, herstel, laden, vorm, rit, evenement, cardioLogs, workoutLogs,
          onNavigate, onStartStrength, onStartTrainer, onStravaImported, onOpgehaald, onRpe: onStravaImported }} />
        <div className="tc-dash-duo">
          <Fietsweek cardioLogs={cardioLogs} vandaag={vandaag} onClick={() => onNavigate("voortgang", "cardio")} />
          <LaatsteRit rit={rit} onOpen={onOpenSession} />
        </div>
        <Advies {...{ coachHistory, workoutLogs, herstel, vandaag, onNavigate }} />
      </div>
      <div className="tc-dash-col">
        <Vorm vorm={vorm} rust={dagenRust(cardioLogs, workoutLogs, vandaag)} onClick={() => onNavigate("voortgang", "belasting")} />
        <PerSport {...{ cardioLogs, workoutLogs, vandaag, evenement }} />
      </div>
      <div className="tc-dash-col">
        <Belasting reeks={vorm?.reeks} />
        <Weekritme {...{ plans, cardioLogs, workoutLogs, vandaag }} onClick={() => onNavigate("planning")} />
      </div>
    </div>
  );
}

function Tegel({ kleur, titel, rechts, onClick, label, className = "", children }) {
  const Element = onClick ? "button" : "section";
  return (
    <Element className={`tc-tile tc-tile-${kleur} ${className}`} onClick={onClick} aria-label={label || titel}>
      <span className="tc-tile-head">
        <span className="tc-tile-title">{titel}</span>
        {typeof rechts === "string" ? <span className="tc-tile-chip">{rechts}</span> : rechts}
      </span>
      {children}
    </Element>
  );
}

/* ---------------------------------- kop ---------------------------------- */

/** De ene zin van vandaag. De belangrijkste reden wint: eerst je lijf, dan je plan. */
function kopregel({ vandaag, sessies, pauze, herstel, vorm, rit, cardioLogs, volgende }) {
  const signaal = herstel?.datum >= plusDagen(vandaag, -1) ? herstel.signalen[0] : null;
  if (pauze) return ["Je hebt pauze.", `Tot en met ${dagNaam(pauze.tot, { weekday: "long", day: "numeric", month: "long" })}`];
  if (signaal) return ["Doe vandaag rustig aan.", `${signaal.label} ${signaal.verschil}`];
  if (vorm?.totaal < -30) return ["Doe vandaag rustig aan.", `Je vorm is ${metTeken(vorm.totaal)}`];
  const open = sessies.find((s) => s.status === "gepland");
  if (open) return ["Vandaag op het programma:", open.naam];
  if (sessies.some((s) => s.status === "gedaan")) return ["Goed bezig.", "Training van vandaag gedaan"];
  if (rit && dagenTussen(rit.date, vandaag) < 7) {
    const sinds = langsteSinds(cardioLogs, rit);
    if (sinds >= 60) return ["Je langste rit in maanden.", `${getal(rit.distance_km, 1)} km ${wanneer(rit.date, vandaag)}`];
  }
  return ["Vandaag rust.", volgende ? `${dagNaam(volgende.date, { weekday: "long" })} weer ${volgende.type}` : "Niets gepland"];
}

function Kop({
  vandaag, plans, pauze, herstel, laden, vorm, rit, evenement, cardioLogs, workoutLogs,
  onNavigate, onStartStrength, onStartTrainer, onStravaImported, onOpgehaald, onRpe,
}) {
  const zonderRpe = ritZonderRpe(cardioLogs, vandaag);
  const sessies = weekritme(plans, cardioLogs, workoutLogs, vandaag).find((d) => d.datum === vandaag).sessies;
  const open = sessies.filter((s) => s.status === "gepland").map((s) => plans.find((p) => p.id === s.id));
  const volgende = plans.filter((p) => p.status === "gepland" && p.date > vandaag).sort((a, b) => (a.date > b.date ? 1 : -1))[0];
  const voorstellen = plans.filter((p) => p.status === "voorgesteld").length;
  const [zin, accent] = laden ? ["Vandaag", ""] : kopregel({ vandaag, sessies, pauze, herstel, vorm, rit, cardioLogs, volgende });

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
          ? `Volgende training: ${volgende.type}, ${dagNaam(volgende.date, { weekday: "long", day: "numeric", month: "short" })}.`
          : "Er staat nog niets gepland voor de komende twee weken.")}
      </p>

      {open.map((p) => {
        const kracht = p.discipline === "kracht";
        const doelen = kracht && Array.isArray(p.krachtDoelen) ? p.krachtDoelen : null;
        return (
          <div className="tc-dash-sessie" key={p.id}>
            <div>
              <strong>{p.type}</strong>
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
        <StravaVerversen onImported={onStravaImported} />
        <GarminVerversen onOpgehaald={onOpgehaald} />
      </div>
    </header>
  );
}

/** De laatste cardio van vandaag of gisteren, als je nog niet zei hoe zwaar die was. */
function ritZonderRpe(cardioLogs, vandaag) {
  const laatste = cardioLogs.filter((c) => c.date <= vandaag).sort((a, b) => (a.date > b.date ? -1 : 1))[0];
  return laatste && laatste.date >= plusDagen(vandaag, -1) && laatste.rpe == null ? laatste : null;
}

function StravaVerversen({ onImported }) {
  const [gekoppeld, setGekoppeld] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState("");
  useEffect(() => { api.getStravaStatus().then((s) => setGekoppeld(s.connected), () => {}); }, []);

  async function ververs() {
    setBezig(true);
    setMelding("");
    try {
      const r = await api.syncStrava(20);
      await onImported();
      const tijd = new Date().toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
      setMelding(`Bijgewerkt uit Strava om ${tijd}: ${r.imported === 0 ? "niets nieuws" : `${r.imported} nieuw`}${r.failed ? `, ${r.failed} mislukt` : ""}`);
    } catch (err) {
      setMelding(`Verversen mislukt: ${err.message}`);
    }
    setBezig(false);
  }

  if (!gekoppeld) return null;
  return (
    <>
      <button className="tc-dash-knop" onClick={ververs} disabled={bezig}>
        <RefreshCw size={15} className={bezig ? "spin" : ""} /> Strava verversen
      </button>
      <span role="status">{melding}</span>
    </>
  );
}

/** Alleen als het Garmin-script op de server langskomt; anders doet de knop niets. */
function GarminVerversen({ onOpgehaald }) {
  const { status, loopt, fout, haalOp } = useGarmin(onOpgehaald);
  const [geklikt, setGeklikt] = useState(false);

  if (!status?.actief) return null;
  let melding = fout && `Garmin verversen mislukt: ${fout}`;
  if (!melding && geklikt) {
    if (loopt) melding = status.bezig ? "Garmin wordt opgehaald…" : "Garmin begint binnen een minuut.";
    else if (status.gelukt) {
      const tijd = new Date(status.klaarAt).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
      melding = `Bijgewerkt uit Garmin om ${tijd}.`;
    } else melding = `Garmin verversen mislukt: ${status.melding}`;
  }
  return (
    <>
      <button className="tc-dash-knop" onClick={() => { haalOp(); setGeklikt(true); }} disabled={loopt}>
        <RefreshCw size={15} className={loopt ? "spin" : ""} /> Garmin verversen
      </button>
      <span role="status">{melding}</span>
    </>
  );
}

/* --------------------------------- tegels -------------------------------- */

/** Wat slaap en herstel aan je vorm doen, in een zin: "slaap −6, HRV −3". */
function herstelTekst(herstel) {
  if (!herstel) return "Nog geen recente nacht gemeten, dus alleen je training telt nu.";
  const delen = herstel.onderdelen.filter((o) => o.punten !== 0);
  if (!delen.length) return "Slaap en herstel zijn normaal.";
  return `Door ${delen.map((o) => `${o.naam} ${metTeken(o.punten)}`).join(", ")}.`;
}

function Vorm({ vorm, rust, onClick }) {
  if (!vorm) {
    return (
      <Tegel kleur="rood" titel="Vorm">
        <p className="tc-tile-tekst">Hier komt je vorm te staan zodra er een krachttraining is met duur en RPE, of een rit met vermogen of hartslag. Voor ritten moet je FTP of maximale hartslag ingevuld zijn.</p>
      </Tegel>
    );
  }
  const { ctl, atl, training, herstel, totaal } = vorm;
  // Van -40 (links) tot +20 (rechts); wat erbuiten valt blijft aan de rand staan.
  const hoek = (v) => Math.PI * (1 - (Math.min(20, Math.max(-40, v)) + 40) / 60);
  const punt = (v, r = 42) => [50 + r * Math.cos(hoek(v)), 50 - r * Math.sin(hoek(v))];
  const boog = (van, tot) => `M${punt(van).join(" ")}A42 42 0 0 1 ${punt(tot).join(" ")}`;
  const [x, y] = punt(totaal);
  return (
    <Tegel kleur="rood" titel="Vorm" rechts={vormNaam(totaal)} onClick={onClick}
      label={`Vorm ${Math.round(totaal)}, ${vormNaam(totaal)}: open de belasting`}>
      <span className="tc-vorm">
        <span>
          <span className="tc-tile-groot">{metTeken(totaal)}</span>
          <span className="tc-tile-tekst">training {metTeken(training)}{herstel && `, herstel ${metTeken(herstel.punten)}`}</span>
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
        <span><strong>{Math.round(ctl)}</strong>fitheid</span>
        <span><strong>{Math.round(atl)}</strong>vermoeid</span>
        <span><strong>{rust ?? "–"}</strong>{rust === 1 ? "dag" : "dagen"} rust</span>
      </span>
      <span className="tc-tile-tekst">{herstelTekst(herstel)}</span>
    </Tegel>
  );
}

function Belasting({ reeks }) {
  const [weken, setWeken] = useState(4);
  const [actief, setActief] = useState(null);
  const dagen = useMemo(() => belastingPerDag(reeks, weken * 7), [reeks, weken]);
  if (!dagen.length) return null;

  const hoogste = dagen.reduce((a, b) => (b.tss > a.tss ? b : a));
  const top = Math.max(hoogste.tss, 1);
  const n = dagen.length;
  const midden = (i) => ((i + 0.5) / n) * 100;
  const tel = (van, tot) => Math.round((reeks || []).slice(van, tot).reduce((s, d) => s + d.tss, 0));
  const gekozen = actief !== null ? dagen[actief] : null;

  return (
    <Tegel kleur="paars" titel="Belasting" rechts={
      <span className="tc-schakel" role="group" aria-label="Periode">
        {[4, 12].map((w) => (
          <button key={w} aria-pressed={weken === w} onClick={() => { setWeken(w); setActief(null); }}>{w} weken</button>
        ))}
      </span>
    }>
      <div className="tc-legenda"><span><i className="tc-legenda-vak" />per dag</span><span><i className="tc-legenda-lijn" />gemiddelde 7 dagen</span></div>
      <div className="tc-staven" onPointerLeave={() => setActief(null)}>
        <span className="tc-staven-top" style={{ left: `${Math.min(94, Math.max(6, midden(dagen.indexOf(hoogste))))}%` }}>{hoogste.tss > 0 && hoogste.tss}</span>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img"
          aria-label={`Belasting per dag over ${weken} weken, hoogste ${hoogste.tss} op ${formatDateNL(hoogste.date)}`}>
          {dagen.map((d, i) => {
            const h = (d.tss / top) * 100;
            return <rect key={d.date} x={(i / n) * 100 + 14 / n} width={72 / n} y={100 - h} height={h} fill="#c9c1ff" opacity={actief === null || actief === i ? 1 : 0.5} />;
          })}
          <polyline points={dagen.map((d, i) => `${midden(i)},${100 - (d.gemiddeld / top) * 100}`).join(" ")}
            fill="none" stroke="#ffd2a8" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          {dagen.map((d, i) => (
            <rect key={d.date} x={(i / n) * 100} width={100 / n} y="0" height="100" fill="transparent"
              onPointerEnter={() => setActief(i)} onPointerDown={() => setActief(i)} />
          ))}
        </svg>
      </div>
      <div className="tc-as">
        {dagen.filter((_, i) => i % (weken === 4 ? 7 : 21) === 0).map((d) => <span key={d.date}>{dagKort(d.date)}</span>)}
        <span>vandaag</span>
      </div>
      <p className="tc-tile-tekst">
        {gekozen
          ? `${dagNaam(gekozen.date, { weekday: "short", day: "numeric", month: "short" })}: ${gekozen.tss} punten${gekozen.kracht ? ` (${gekozen.kracht} kracht)` : ""}, gemiddeld ${Math.round(gekozen.gemiddeld)} per dag.`
          : `Laatste 7 dagen ${tel(-7)} punten, de 7 dagen ervoor ${tel(-14, -7)}.`}
      </p>
    </Tegel>
  );
}

function Fietsweek({ cardioLogs, vandaag, onClick }) {
  const weken = useMemo(() => fietsweken(cardioLogs, vandaag), [cardioLogs, vandaag]);
  const nu = weken[weken.length - 1];
  const vorige = weken[weken.length - 2];
  const top = Math.max(...weken.map((w) => w.km), 1);
  return (
    <Tegel kleur="teal" titel="Fietsweek" rechts="deze week" onClick={onClick}
      label={`Fietsweek: ${getal(nu.km, 1)} km deze week, vorige week ${getal(vorige.km, 1)} km. Open de cardio.`}>
      <span className="tc-tile-groot">{getal(nu.km, 1)}<small>km</small></span>
      {/* Tijd erbij, want een rit op de trainer heeft geen kilometers. */}
      <span className="tc-tile-tekst">
        {nu.ritten ? `${nu.ritten} ${nu.ritten === 1 ? "rit" : "ritten"}, ${duur(nu.minuten)}` : "Nog niet gefietst"} · vorige week {getal(vorige.km, 1)} km
      </span>
      <span className="tc-weekstaven" aria-hidden="true">
        {weken.map((w, i) => (
          <span key={w.van} title={`Week van ${formatDateNL(w.van)}: ${getal(w.km, 1)} km`}>
            <i style={{ height: `${Math.max(3, (w.km / top) * 100)}%` }} className={w === nu ? "nu" : ""} />
            <span>{i % 2 ? dagKort(w.van) : ""}</span>
          </span>
        ))}
      </span>
    </Tegel>
  );
}

function LaatsteRit({ rit, onOpen }) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    setDetail(null);
    if (!rit) return;
    let weg = false;
    api.getCardioProfile(rit.id).then((d) => { if (!weg) setDetail(d); }, () => {});
    return () => { weg = true; };
  }, [rit?.id]);

  if (!rit) return <Tegel kleur="blauw" titel="Laatste rit"><p className="tc-tile-tekst">Nog geen ritten.</p></Tegel>;
  const route = routePunten(detail?.route);
  // Binnen is er geen route. Dan het verloop van de rit zelf.
  const verloop = !route && (detail?.profile || []).map((p) => p.gemVermogen ?? p.gemHartslag).filter((v) => v != null);
  const feiten = [
    rit.distance_km ? duur(rit.duration_min || 0) : null,
    rit.distance_km && rit.duration_min ? `${getal(rit.distance_km / (rit.duration_min / 60), 1)} km/u` : null,
    rit.avg_power ? `${rit.avg_power} W` : null,
    rit.avg_hr ? `${rit.avg_hr} bpm` : null,
  ].filter(Boolean);
  return (
    <Tegel kleur="blauw" titel="Laatste rit" rechts={dagNaam(rit.date, { weekday: "short", day: "numeric", month: "short" })}
      onClick={() => onOpen(rit.id)} label={`Laatste rit, ${formatDateNL(rit.date)}: open de details`}>
      <span className="tc-rit-beeld" aria-hidden="true">
        {route && (
          <svg viewBox="0 0 100 100">
            <polyline points={route.map((p) => p.join(",")).join(" ")} fill="none" stroke="#a9d4ff" strokeWidth="2" strokeLinejoin="round" />
            <circle cx={route[0][0]} cy={route[0][1]} r="3" fill="#ffb37a" />
          </svg>
        )}
        {verloop?.length > 2 && (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            <polyline points={verloop.map((v, i) => `${(i / (verloop.length - 1)) * 100},${95 - (v / Math.max(...verloop)) * 85}`).join(" ")}
              fill="none" stroke="#a9d4ff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
        {!route && !(verloop?.length > 2) && <Bike size={44} strokeWidth={1.2} />}
      </span>
      <span className="tc-tile-groot">{rit.distance_km ? <>{getal(rit.distance_km, 1)}<small>km</small></> : duur(rit.duration_min || 0)}</span>
      <span className="tc-tile-tekst">{feiten.join(" · ")}</span>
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

function PerSport({ cardioLogs, workoutLogs, vandaag, evenement }) {
  const [dagen, setDagen] = useState(bewaardePeriode);
  const sporten = useMemo(() => perSport(cardioLogs, workoutLogs, vandaag, dagen), [cardioLogs, workoutLogs, vandaag, dagen]);
  const totaal = sporten.reduce((s, x) => s + x.aantal, 0);
  const langste = langsteRit(cardioLogs, vandaag, dagen);
  const doel = afstandVan(evenement);
  const omtrek = 2 * Math.PI * 40;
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
    <Tegel kleur="navy" titel="Trainingen per sport" rechts={keuze} className="tc-tile-groei">
      <div className="tc-sport">
        <div className="tc-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="11" />
            {sporten.map((s) => {
              const lengte = (s.aantal / totaal) * omtrek;
              const spleet = sporten.length > 1 ? 1.6 : 0;
              const boog = (
                <circle key={s.sport} cx="50" cy="50" r="40" fill="none" stroke={kleurVan(s.sport)} strokeWidth="11"
                  strokeDasharray={`${lengte - spleet} ${omtrek}`} strokeDashoffset={-begin} transform="rotate(-90 50 50)" />
              );
              begin += lengte;
              return boog;
            })}
          </svg>
          <span><strong>{totaal}</strong>{totaal === 1 ? "training" : "trainingen"}</span>
        </div>
        <div className="tc-langste">
          <span>Langste rit</span>
          {doel && <span className="tc-langste-vat" aria-hidden="true"><i style={{ height: `${Math.min(100, (langste / doel) * 100)}%` }} /></span>}
          <strong>{getal(langste, 1)} km</strong>
          {doel && <span>van {getal(doel)} km</span>}
        </div>
      </div>
      <ul className="tc-sportlijst">
        {sporten.map((s) => (
          <li key={s.sport} style={{ borderColor: kleurVan(s.sport) }}>
            {s.sport}<strong>{s.aantal}×</strong>{s.minuten !== null && <span>{duur(s.minuten)}</span>}{s.minuten !== null && s.zonderTijd > 0 && <span> ({s.zonderTijd}× zonder tijd)</span>}
          </li>
        ))}
        {totaal === 0 && <li>Nog geen trainingen in deze periode.</li>}
      </ul>
    </Tegel>
  );
}

function Weekritme({ plans, cardioLogs, workoutLogs, vandaag, onClick }) {
  const dagen = weekritme(plans, cardioLogs, workoutLogs, vandaag);
  const gepland = dagen.flatMap((d) => d.sessies).filter((s) => s.gepland);
  const hierna = dagen.find((d) => d.datum > vandaag && d.sessies.some((s) => s.status === "gepland"))?.datum;
  return (
    <Tegel kleur="leisteen" titel="Ritme van deze week" className="tc-tile-groei" onClick={onClick}
      rechts={gepland.length ? `${gepland.filter((s) => s.status === "gedaan").length} van ${gepland.length} gedaan` : "niets gepland"}
      label="Ritme van deze week: open de planning">
      <span className="tc-ritme">
        {dagen.map((d, i) => (
          <span key={d.datum} className={"tc-ritme-dag" + (d.datum === vandaag ? " nu" : d.datum === hierna ? " hierna" : "")}>
            <span className="tc-ritme-naam">{WEEKDAG_KORT[i]} {Number(d.datum.slice(8))}</span>
            <span className="tc-ritme-sessies">
              {d.sessies.length === 0 && <span className="tc-ritme-rust">{d.datum < vandaag ? "Geen training" : "Rust"}</span>}
              {d.sessies.map((s) => (
                <span key={s.id} className="tc-ritme-sessie">
                  <i className={`tc-ritme-stip ${s.status}`}>
                    {s.status === "gedaan" && <Check size={11} strokeWidth={3} />}
                    {s.status === "overgeslagen" && <Minus size={11} strokeWidth={3} />}
                  </i>
                  <span>
                    <strong>{s.naam}</strong>
                    <small>{s.status === "overgeslagen" ? "overgeslagen" : s.uitleg}</small>
                    <span className="tc-sr">{s.status}</span>
                  </span>
                </span>
              ))}
            </span>
            {(d.datum === vandaag || d.datum === hierna) && <span className="tc-ritme-merk">{d.datum === vandaag ? "vandaag" : "hierna"}</span>}
          </span>
        ))}
      </span>
    </Tegel>
  );
}

function Advies({ coachHistory, workoutLogs, herstel, vandaag, onNavigate }) {
  const coach = coachHistory?.[0];
  const kracht = workoutLogs.map((w) => w.date).filter((d) => d <= vandaag).sort();
  const recent = kracht.filter((d) => d > plusDagen(vandaag, -14)).length;
  const kaarten = [
    {
      id: "coach", titel: "Coach", Icoon: Sparkles, naar: ["coach"],
      tekst: coach?.analyse || coach?.rawFeedback || "Nog geen advies gevraagd.",
      meta: coach ? formatDateNL(coach.date.slice(0, 10)) : null, actie: coach ? "Lees verder" : "Vraag advies",
    },
    {
      id: "kracht", titel: "Kracht", Icoon: Dumbbell, naar: ["voortgang", "kracht"], actie: "Voortgang",
      tekst: kracht.length
        ? `${recent} ${recent === 1 ? "sessie" : "sessies"} in 14 dagen. De laatste was ${wanneer(kracht.at(-1), vandaag)}.`
        : "Nog geen krachttraining gelogd.",
    },
    {
      id: "herstel", titel: "Herstel", Icoon: Moon, naar: ["voortgang", "herstel"], actie: "Bekijk herstel",
      tekst: !herstel
        ? "Nog te weinig metingen om iets over je herstel te zeggen."
        : `${herstel.signalen.length ? "Wijkt af van normaal." : "Binnen je normale bereik."} ` +
          (herstel.signalen.length ? herstel.signalen : herstel.tegels)
            .map((t) => `${t.label} ${t.waarde}${t.eenheid && t.eenheid !== "max" ? ` ${t.eenheid}` : ""}`).join(", ") + ".",
      meta: herstel ? formatDateNL(herstel.datum) : null,
    },
  ];
  return (
    <Tegel kleur="oranje" titel="Advies">
      <div className="tc-advies">
        {kaarten.map(({ id, titel, Icoon, naar, tekst, meta, actie }) => (
          <button key={id} onClick={() => onNavigate(...naar)}>
            <span className="tc-advies-icoon"><Icoon size={14} aria-hidden="true" /></span>
            <strong>{titel}</strong>
            {meta && <small>{meta}</small>}
            <span className="tc-advies-tekst">{tekst}</span>
            <span className="tc-advies-actie">{actie} <ChevronRight size={13} aria-hidden="true" /></span>
          </button>
        ))}
      </div>
    </Tegel>
  );
}
