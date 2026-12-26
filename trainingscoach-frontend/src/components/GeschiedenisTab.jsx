import { useState, useEffect, useMemo, useRef, Fragment } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { TrendingUp, Search, Pencil, Loader2 } from "lucide-react";
import ConfirmDeleteButton from "./shared/ConfirmDeleteButton";
import { formatDateNL, todayStr, computeAvgSpeedKmh, computeForm, getWeightAtDate, computeSessionRpe, subTypeLabel, surfaceLabel } from "../lib/calculations";
import { komma, timeOfDayLabel } from "../lib/uiHelpers";
import CijferTegels from "./shared/CijferTegels";
import WorkoutLogEditor from "./WorkoutLogEditor";
import KrachtOverzicht from "./KrachtOverzicht";
import AnalyseTab from "./AnalyseTab";
import WeightTab from "./WeightTab";
import WellnessTab from "./WellnessTab";
import { minutenAlsDuur } from "../lib/recovery";
import WeekTab from "./WeekTab";
import * as api from "../api/client";
import useVorm from "../lib/useVorm";
import { sportenIn, sportVan } from "../lib/dashboard";
import { AS, kleurVan, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";

const ONDERTITEL = {
  week: "je week op een rij",
  kracht: "je week en je oefeningen", cardio: "al je sessies", belasting: "fitness en vermoeidheid",
  analyse: "wat je kunt", gewicht: "je lichaam", herstel: "slaap en hartslag",
};

const korteDatum = (d) => new Date(d + "T00:00:00").toLocaleDateString("nl-NL", { day: "numeric", month: "short" });

/**
 * Voortgang: alles waar je op terugkijkt, op één plek.
 *
 * Gewicht en Herstel waren eigen tabbladen in de hoofdnavigatie, naast deze.
 * Allemaal schermen om terug te kijken, en de meetwaarden komen bijna altijd
 * vanzelf binnen (weegschaal, horloge) — het handmatige formulier staat
 * onderaan elk scherm voor de uitzondering.
 */
const metPlus = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${komma(Math.abs(n))}`;

/** Hoe het herstelgetal in je vorm is opgebouwd, meting voor meting. */
function HerstelOpbouw({ herstel, onHerstel }) {
  if (!herstel) return <p className="tc-import-help">Herstel telt nog niet mee: daarvoor zijn minstens acht nachten nodig, met een meting van gisteren of vannacht.</p>;
  const toon = (o, v) => (o.id === "slaap" ? minutenAlsDuur(v) : `${v} ${o.eenheid}`);
  const vannacht = herstel.onderdelen.every((o) => o.datum === todayStr());
  const som = herstel.onderdelen.reduce((s, o) => s + o.punten, 0);
  return (
    <section className="tc-tabel-tegel" aria-label="Opbouw van je herstel">
      <table className="tc-table tc-table-smal">
        <thead><tr><th /><th>{vannacht ? "Vannacht" : "Laatste nacht"}</th><th>3 nachten</th><th>Normaal</th><th>Punten</th></tr></thead>
        <tbody>
          {herstel.onderdelen.map((o) => (
            <tr key={o.id}><td>{o.naam[0].toUpperCase() + o.naam.slice(1)}</td><td className="tc-mono">{toon(o, o.laatste)}</td><td className="tc-mono">{toon(o, o.drie)}</td><td className="tc-mono">{toon(o, o.normaal)}</td><td className="tc-mono">{metPlus(o.punten)}</td></tr>
          ))}
          <tr><td><strong>Samen</strong></td><td /><td /><td /><td className="tc-mono"><strong>{metPlus(herstel.punten)}</strong></td></tr>
        </tbody>
      </table>
      <p className="tc-import-help">
        {som !== herstel.punten && `Opgeteld is het ${metPlus(som)}, maar herstel geeft hooguit +5 en trekt hooguit 20 af. `}
        <button className="tc-link-btn" onClick={onHerstel}>Bekijk je nachten</button>
      </p>
    </section>
  );
}

export default function GeschiedenisTab({ schema, workoutLogs, cardioLogs, weightLogs, updateWorkoutLog, deleteWorkoutLog, deleteCardioLog, onOpenSession, onOpenKracht, addWeightLog, deleteWeightLog, sub: subVanBuiten, onSubChange, setSchema, schemaBewaard, onPlanning }) {
  // App mag het onderdeel bepalen (Vandaag springt zo naar Herstel of
  // Belasting); zonder die props houdt het tabblad het zelf bij.
  const [eigenSub, setEigenSub] = useState("kracht");
  const sub = subVanBuiten ?? eigenSub;
  const setSub = onSubChange ?? setEigenSub;
  // Op een telefoon schuift de rij; kom je via Vandaag binnen op Herstel, dan
  // moet dat onderdeel wel in beeld staan.
  const subRij = useRef(null);
  useEffect(() => {
    subRij.current?.querySelector('[class*="active-"]')?.scrollIntoView?.({ inline: "center", block: "nearest" });
  }, [sub]);
  const [expandedProfileId, setExpandedProfileId] = useState(null);
  const [isolatedSeries, setIsolatedSeries] = useState(null);
  const [editingLogId, setEditingLogId] = useState(null);
  // Traces are fetched per session on expand rather than shipped with the list,
  // and kept once fetched so collapsing and reopening doesn't re-request.
  const [profiles, setProfiles] = useState({});
  const [loadingProfileId, setLoadingProfileId] = useState(null);

  async function toggleProfile(id) {
    setIsolatedSeries(null);
    if (expandedProfileId === id) {
      setExpandedProfileId(null);
      return;
    }
    setExpandedProfileId(id);
    if (profiles[id]) return;
    setLoadingProfileId(id);
    try {
      const { profile } = await api.getCardioProfile(id);
      setProfiles((prev) => ({ ...prev, [id]: profile || [] }));
    } catch {
      setProfiles((prev) => ({ ...prev, [id]: [] })); // toont de lege staat, geen kapotte grafiek
    } finally {
      setLoadingProfileId(null);
    }
  }

  function handleLegendClick(e) {
    setIsolatedSeries((prev) => (prev === e.dataKey ? null : e.dataKey));
  }

  function seriesOpacity(dataKey) {
    return isolatedSeries === null || isolatedSeries === dataKey ? 1 : 0;
  }
  const allExerciseNames = useMemo(() => {
    const names = new Set();
    schema.days.forEach((d) => d.exercises.forEach((e) => e.name && names.add(e.name)));
    workoutLogs.forEach((l) => l.exercises.forEach((e) => names.add(e.name)));
    return Array.from(names);
  }, [schema, workoutLogs]);
  const [selectedEx, setSelectedEx] = useState(allExerciseNames[0] || "");
  const verloop = useRef(null);

  useEffect(() => {
    if (!selectedEx && allExerciseNames.length) setSelectedEx(allExerciseNames[0]);
  }, [allExerciseNames]);

  const exChartData = useMemo(() => {
    return workoutLogs
      .filter((l) => l.exercises.some((e) => e.name === selectedEx))
      .map((l) => {
        const ex = l.exercises.find((e) => e.name === selectedEx);
        const maxWeight = Math.max(...ex.sets.map((s) => s.weight));
        return { date: l.date, label: formatDateNL(l.date), maxWeight, herhalingen: Math.max(...ex.sets.map((s) => s.reps || 0)) };
      })
      .sort((a, b) => (a.date > b.date ? 1 : -1));
  }, [workoutLogs, selectedEx]);
  // Zonder gewicht (plank, pull-up) is een lijn op 0 kg leeg; dan zeggen de herhalingen iets.
  const inHerhalingen = exChartData.length > 0 && exChartData.every((d) => !d.maxWeight);

  // Een wandeling van 5 km na een rit van 60 km leek in één lijn op een inzinking.
  // Elke sport heeft daarom zijn eigen lijn, en je kunt er één uitkiezen.
  const sporten = useMemo(() => sportenIn(cardioLogs), [cardioLogs]);
  const [gekozenSport, setGekozenSport] = useState(null);
  const sport = sporten.includes(gekozenSport) ? gekozenSport : null;
  const zichtbareLogs = sport ? cardioLogs.filter((c) => sportVan(c.type) === sport) : cardioLogs;
  // Zwemmen of een rit in ERG-modus heeft vaak geen afstand; dan zegt de duur meer.
  const maat = zichtbareLogs.some((c) => c.distance_km) ? "distance_km" : "duration_min";
  const cardioChartData = [...zichtbareLogs]
    .filter((c) => c[maat])
    .sort((a, b) => (a.date > b.date ? 1 : -1))
    .map((c) => ({ label: formatDateNL(c.date), [sportVan(c.type)]: c[maat] }));
  const lijnen = sporten.filter((s) => cardioChartData.some((d) => s in d));

  const vorm = useVorm({ cardioLogs, workoutLogs, profiel: schema.profile });
  const trainingLoadSeries = vorm?.reeks ?? null;
  const recentLoadSeries = trainingLoadSeries
    ? trainingLoadSeries.slice(-90).map((d) => ({ ...d, label: korteDatum(d.date) }))
    : null;

  // Zonder duur of RPE is er geen belasting te berekenen; dat moet je kunnen zien.
  const zonderRpe = workoutLogs.filter((l) => computeSessionRpe(l) === null).length;

  const editingLog = editingLogId ? workoutLogs.find((l) => l.id === editingLogId) : null;

  return (
    <div>
      <h1 className="tc-title">Voortgang <em>{ONDERTITEL[sub]}</em></h1>
      <div className="tc-subtabs" ref={subRij}>
        <button className={"tc-subtab" + (sub === "week" ? " active-event" : "")} onClick={() => setSub("week")}>Week</button>
        <button className={"tc-subtab" + (sub === "kracht" ? " active-strength" : "")} onClick={() => setSub("kracht")}>Kracht</button>
        <button className={"tc-subtab" + (sub === "cardio" ? " active-cardio" : "")} onClick={() => setSub("cardio")}>Cardio</button>
        <button className={"tc-subtab" + (sub === "belasting" ? " active-event" : "")} onClick={() => setSub("belasting")}>Belasting</button>
        <button className={"tc-subtab" + (sub === "analyse" ? " active-cardio" : "")} onClick={() => setSub("analyse")}>Zones en FTP</button>
        <button className={"tc-subtab" + (sub === "gewicht" ? " active-event" : "")} onClick={() => setSub("gewicht")}>Gewicht</button>
        <button className={"tc-subtab" + (sub === "herstel" ? " active-cardio" : "")} onClick={() => setSub("herstel")}>Herstel</button>
      </div>

      {sub === "week" && <WeekTab onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} onPlanning={onPlanning} />}

      {sub === "kracht" && (
        <div>
          {allExerciseNames.length === 0 ? (
            <div className="tc-empty"><p>Nog geen krachtdata gelogd.</p></div>
          ) : (
            <>
              {workoutLogs.length > 0 && (
                <KrachtOverzicht workoutLogs={workoutLogs} gekozen={selectedEx} onKies={(naam) => {
                  setSelectedEx(naam);
                  verloop.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
                }} />
              )}
              <h2 className="tc-section-title" ref={verloop}>Verloop per oefening</h2>
              <select className="tc-input tc-select-inline" aria-label="Oefening" value={selectedEx} onChange={(e) => setSelectedEx(e.target.value)}>
                {allExerciseNames.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <div className="tc-duo">
              <div className="tc-chart-wrap">
                <ResponsiveContainer width="100%" height={280}>
                  <LineChart data={exChartData} margin={{ top: 5, right: 40, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                    <XAxis dataKey="label" stroke={AS} fontSize={12} minTickGap={28} interval="preserveStartEnd" />
                    {/* Niet vanaf nul: je bankt nooit 0 kg, dus die nul voegt
                        niets toe en drukt een opbouw van 80 naar 90 kg plat
                        tot een streep bovenin. Rond de echte waarden schalen
                        laat zien waar het hier om gaat. */}
                    <YAxis stroke={AS} fontSize={12} unit={inHerhalingen ? "×" : "kg"} allowDecimals={!inHerhalingen}
                      domain={inHerhalingen ? [(min) => Math.max(0, min - 2), "dataMax + 2"] : [(min) => Math.max(0, min - 5), "dataMax + 5"]} />
                    <Tooltip contentStyle={TOOLTIP} />
                    <Line type="monotone" dataKey={inHerhalingen ? "herhalingen" : "maxWeight"} stroke={KLEUR.oranje} strokeWidth={2} dot={{ fill: KLEUR.oranje, r: 3 }} name={inHerhalingen ? "Meeste herhalingen" : "Max gewicht (kg)"} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="tc-tabel-tegel tc-table-scroll">
              <table className="tc-table">
                <thead><tr><th></th><th>Datum</th><th>Moment</th><th>Sets</th><th>Duur</th><th>Gem./Max HR</th><th>RPE</th><th>sRPE</th><th></th></tr></thead>
                <tbody>
                  {workoutLogs.filter((l) => l.exercises.some((e) => e.name === selectedEx)).map((l) => {
                    const ex = l.exercises.find((e) => e.name === selectedEx);
                    const sRpe = computeSessionRpe(l);
                    return (
                      // De hele regel opent de analyse; de knoppen erin doen hun eigen werk.
                      <tr key={l.id} className="tc-rij-klik"
                        onClick={(e) => { if (!e.target.closest("button")) onOpenKracht?.(l.id); }}>
                        {/* Vooraan, zodat hij op een telefoon niet buiten beeld valt. */}
                        <td>
                          <button className="tc-icon-btn" title="Analyse en beoordeling" onClick={() => onOpenKracht?.(l.id)}>
                            <Search size={14} />
                          </button>
                          <button className="tc-icon-btn" title="Deze training bewerken"
                            onClick={() => setEditingLogId(l.id)}>
                            <Pencil size={14} />
                          </button>
                        </td>
                        <td>{formatDateNL(l.date)}</td>
                        <td>{l.timeOfDay ? timeOfDayLabel(l.timeOfDay) : "–"}</td>
                        <td className="tc-mono">{ex.sets.map((s) => `${komma(s.weight)}×${s.reps}`).join(", ")}</td>
                        <td className="tc-mono">{l.durationMin ? `${l.durationMin} min` : "–"}</td>
                        <td className="tc-mono">{l.hartslag ? `${l.hartslag.gemiddeld} / ${l.hartslag.max ?? "–"}` : "–"}</td>
                        <td className="tc-mono">{l.rpe ?? "–"}</td>
                        <td className="tc-mono">{sRpe ?? "–"}</td>
                        <td><ConfirmDeleteButton onConfirm={() => deleteWorkoutLog(l.id)} title="Deze training verwijderen" /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="tc-import-help">
                Klik op een training voor de analyse, met het verloop van je hartslag en het oordeel van de coach.
                Met het potlood corrigeer je hem.
              </p>
              </div>
              </div>
            </>
          )}
        </div>
      )}

      {sub === "cardio" && (
        <div>
          {cardioLogs.length === 0 ? (
            <div className="tc-empty"><p>Nog geen cardiodata gelogd.</p></div>
          ) : (
            <>
              {sporten.length > 1 && (
                <select className="tc-input tc-select-inline" aria-label="Sport" value={sport || ""}
                  onChange={(e) => setGekozenSport(e.target.value || null)}>
                  <option value="">Alle sporten</option>
                  {sporten.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              )}
              <div className="tc-chart-wrap">
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={cardioChartData} margin={{ top: 5, right: 40, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                    <XAxis dataKey="label" stroke={AS} fontSize={12} minTickGap={28} interval="preserveStartEnd" />
                    <YAxis stroke={AS} fontSize={12} width={64} unit={maat === "distance_km" ? " km" : " min"} />
                    <Tooltip contentStyle={TOOLTIP} formatter={(waarde, naam) => [`${komma(waarde)} ${maat === "distance_km" ? "km" : "min"}`, naam]} />
                    {lijnen.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
                    {lijnen.map((s) => (
                      <Line key={s} type="monotone" dataKey={s} name={s} stroke={kleurVan(s)} strokeWidth={2}
                        dot={{ fill: kleurVan(s), r: 3 }} connectNulls />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="tc-tabel-tegel tc-table-scroll">
              <table className="tc-table">
                <thead><tr><th>Datum</th><th>Moment</th><th>Type</th><th>Duur</th><th>Afstand</th><th>Gem./Max HR</th><th>Snelheid</th><th>Vermogen</th><th>Cadans</th><th>Hoogte</th><th></th><th></th></tr></thead>
                <tbody>
                  {zichtbareLogs.map((c) => (
                    <Fragment key={c.id}>
                      <tr>
                        <td>{formatDateNL(c.date)}</td>
                        <td>{c.timeOfDay ? timeOfDayLabel(c.timeOfDay) : "–"}</td>
                        {/* Met het fietstype erbij, want dit is de tabel waar je
                            16,6 km/u naast 25,2 km/u ziet staan en je afvraagt
                            wat er aan de hand is. */}
                        <td>
                          {c.type}
                          {/* Onder elkaar, niet ernaast: naast de sport duwden
                              deze labels de tabel breder dan het scherm en
                              vielen de knoppen rechts eraf. */}
                          {(c.subType || c.surface || c.rpe) && (
                            <div className="tc-table-sublabel">
                              {[subTypeLabel(c.subType), surfaceLabel(c.surface), c.rpe && `RPE ${komma(c.rpe)}`].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </td>
                        <td className="tc-mono">
                          {c.duration_min ? `${komma(c.duration_min)} min` : "–"}
                          {c.total_duration_min && c.total_duration_min > c.duration_min ? ` (${komma(c.total_duration_min)})` : ""}
                        </td>
                        <td className="tc-mono">{c.distance_km ? `${komma(c.distance_km)} km` : "–"}</td>
                        <td className="tc-mono">{c.avg_hr ? `${c.avg_hr}` : "–"}{c.max_hr ? ` / ${c.max_hr} bpm` : (c.avg_hr ? " bpm" : "")}</td>
                        <td className="tc-mono">{computeAvgSpeedKmh(c.distance_km, c.duration_min) ? `${komma(computeAvgSpeedKmh(c.distance_km, c.duration_min))} km/u` : "–"}</td>
                        <td className="tc-mono">
                          {c.avg_power ? `${c.avg_power}` : "–"}{c.max_power ? ` / ${c.max_power} W` : (c.avg_power ? " W" : "")}
                          {c.weighted_avg_power ? ` (NP ${c.weighted_avg_power})` : ""}
                          {c.avg_power && getWeightAtDate(weightLogs, c.date) ? ` · ${komma((c.avg_power / getWeightAtDate(weightLogs, c.date)).toFixed(1))} W/kg` : ""}
                        </td>
                        <td className="tc-mono">{c.avg_cadence ? `${c.avg_cadence}` : "–"}{c.max_cadence ? ` / ${c.max_cadence}` : ""}</td>
                        <td className="tc-mono">{c.elevation_gain_m ? `↑${c.elevation_gain_m}m` : "–"}{c.elevation_loss_m ? ` ↓${c.elevation_loss_m}m` : ""}</td>
                        <td>
                          <button className="tc-icon-btn" title="Analyse en beoordeling"
                            onClick={() => onOpenSession && onOpenSession(c.id)}>
                            <Search size={14} />
                          </button>
                          {c.hasProfile && (
                            <button className="tc-icon-btn" title="Toon verloop"
                              onClick={() => toggleProfile(c.id)} disabled={loadingProfileId === c.id}>
                              {loadingProfileId === c.id ? <Loader2 size={14} className="spin" /> : <TrendingUp size={14} />}
                            </button>
                          )}
                        </td>
                        <td><ConfirmDeleteButton onConfirm={() => deleteCardioLog(c.id)} title="Deze sessie verwijderen" /></td>
                      </tr>
                      {expandedProfileId === c.id && profiles[c.id] && profiles[c.id].length > 0 && (
                        <tr>
                          <td colSpan={12}>
                            <div className="tc-chart-wrap" style={{ marginTop: 8, marginBottom: 8 }}>
                              <ResponsiveContainer width="100%" height={200}>
                                <LineChart data={profiles[c.id]}>
                                  <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                                  <XAxis dataKey="tMin" stroke={AS} fontSize={12} unit="m" />
                                  <YAxis yAxisId="hr" stroke={KLEUR.oranje} fontSize={12} domain={["auto", "auto"]} />
                                  <YAxis yAxisId="speed" orientation="right" stroke={KLEUR.teal} fontSize={12} domain={["auto", "auto"]} />
                                  {c.avg_power != null && (
                                    <YAxis yAxisId="power" orientation="right" stroke={KLEUR.paars} fontSize={12} domain={["auto", "auto"]} />
                                  )}
                                  {c.avg_cadence != null && <YAxis yAxisId="cadence" hide domain={["auto", "auto"]} />}
                                  {c.elevation_gain_m != null && <YAxis yAxisId="elevation" hide domain={["auto", "auto"]} />}
                                  <Tooltip contentStyle={TOOLTIP} />
                                  <Legend
                                    wrapperStyle={{ fontSize: 12, cursor: "pointer" }}
                                    onClick={handleLegendClick}
                                    formatter={(value, entry) => (
                                      <span style={{ opacity: seriesOpacity(entry.dataKey) === 0 ? 0.4 : 1 }}>{value}</span>
                                    )}
                                  />
                                  <Line yAxisId="hr" type="monotone" dataKey="gemHartslag" stroke={KLEUR.oranje} strokeWidth={2} strokeOpacity={seriesOpacity("gemHartslag")} dot={false} name="Hartslag (bpm)" connectNulls />
                                  <Line yAxisId="speed" type="monotone" dataKey="gemSnelheidKmu" stroke={KLEUR.teal} strokeWidth={2} strokeOpacity={seriesOpacity("gemSnelheidKmu")} dot={false} name="Snelheid (km/u)" connectNulls />
                                  {c.avg_power != null && (
                                    <Line yAxisId="power" type="monotone" dataKey="gemVermogen" stroke={KLEUR.paars} strokeWidth={2} strokeOpacity={seriesOpacity("gemVermogen")} dot={false} name="Vermogen (W)" connectNulls />
                                  )}
                                  {c.avg_cadence != null && (
                                    <Line yAxisId="cadence" type="monotone" dataKey="gemCadans" stroke={KLEUR.blauw} strokeWidth={2} strokeOpacity={seriesOpacity("gemCadans")} dot={false} strokeDasharray="4 3" name="Cadans" connectNulls />
                                  )}
                                  {c.elevation_gain_m != null && (
                                    <Line yAxisId="elevation" type="monotone" dataKey="hoogte" stroke={KLEUR.grijs} strokeWidth={2} strokeOpacity={seriesOpacity("hoogte")} dot={false} strokeDasharray="2 2" name="Hoogte (m)" connectNulls />
                                  )}
                                </LineChart>
                              </ResponsiveContainer>
                            </div>
                            <p className="tc-import-help" style={{ marginTop: 0 }}>
                              Klik op een naam in de legenda om alleen die lijn te tonen — nogmaals klikken toont ze weer allemaal.
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          )}
        </div>
      )}

      {sub === "belasting" && (
        <>
          {!trainingLoadSeries && !schema.profile?.ftp && !schema.profile?.maxHr ? (
            <div className="tc-empty">
              <p>Vul je FTP en/of max. hartslag in bij <button className="tc-link-btn" onClick={() => setSub("analyse")}>Zones en FTP</button> om trainingsbelasting (TSS/CTL/ATL) te berekenen.</p>
            </div>
          ) : !trainingLoadSeries ? (
            <div className="tc-empty"><p>Nog geen trainingen om belasting uit te berekenen.</p></div>
          ) : (
            <>
              {/* Van links naar rechts een som, in de kleuren van de lijnen eronder; onder de -10 wordt vorm rood. */}
              <CijferTegels tegels={[
                { kleur: "paars", titel: "Fitheid", waarde: komma(vorm.ctl), tekst: "gemiddelde van 42 dagen" },
                { kleur: "teal", titel: "Vermoeidheid", waarde: `−${komma(vorm.atl)}`, tekst: "gemiddelde van 7 dagen" },
                { kleur: "blauw", titel: "Herstel", waarde: vorm.herstel ? metPlus(vorm.herstel.punten) : "–", tekst: vorm.herstel ? "uit je nachten" : "telt nog niet mee" },
                { kleur: vorm.totaal < -10 ? "rood" : "oranje", titel: "Vorm", waarde: metPlus(vorm.totaal), tekst: "alles samen" },
              ]} />
              <div className="tc-helften">
                <section>
                  <h2 className="tc-section-title">Herstel per meting</h2>
                  <HerstelOpbouw herstel={vorm.herstel} onHerstel={() => setSub("herstel")} />
                </section>
                <section>
                  <h2 className="tc-section-title">Verloop</h2>
              <div className="tc-chart-wrap">
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={recentLoadSeries} margin={{ top: 5, right: 40, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                    <XAxis dataKey="label" stroke={AS} fontSize={11} minTickGap={28} interval="preserveStartEnd" />
                    <YAxis stroke={AS} fontSize={12} />
                    <Tooltip contentStyle={TOOLTIP} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="ctl" stroke={KLEUR.paars} strokeWidth={2} dot={false} name="Fitheid (CTL)" />
                    <Line type="monotone" dataKey="atl" stroke={KLEUR.teal} strokeWidth={2} dot={false} name="Vermoeidheid (ATL)" />
                    <Line type="monotone" dataKey="tsb" stroke={KLEUR.oranje} strokeWidth={2} dot={false} name="Vorm uit training (TSB)" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
                </section>
              </div>
              <details className="tc-import-help">
                <summary>Hoe wordt dit berekend?</summary>
                <p>
                  Fitheid en vermoeidheid komen uit al je trainingen: cardio telt als TSS, kracht als uren × RPE × 10.
                  {zonderRpe > 0 && ` ${zonderRpe} krachttraining${zonderRpe === 1 ? "" : "en"} zonder duur of RPE ${zonderRpe === 1 ? "telt" : "tellen"} niet mee.`}
                  {!schema.profile?.ftp && schema.profile?.maxHr && " Zonder FTP is dit een schatting op basis van hartslag, minder nauwkeurig dan met vermogensdata."}
                </p>
                <p>
                  Voor herstel telt de laatste nacht voor de helft en het gemiddelde van je laatste drie nachten voor de andere helft.
                  Kleine verschillen met normaal geven geen punten. Herstel geeft hooguit +5 en trekt hooguit 20 af.
                </p>
                <p>
                  Vorm rond 0 is in balans, onder −20 loop je risico op overbelasting en ruim boven 0 ben je uitgerust.
                  De lijn voor vorm toont alleen het trainingsdeel, zonder herstel.
                </p>
              </details>
            </>
          )}
        </>
      )}

      {sub === "analyse" && <AnalyseTab embedded schema={schema} setSchema={setSchema} schemaBewaard={schemaBewaard} />}
      {sub === "gewicht" && (
        <div className="tc-embedded">
          <WeightTab weightLogs={weightLogs} addWeightLog={addWeightLog} deleteWeightLog={deleteWeightLog} />
        </div>
      )}
      {sub === "herstel" && (
        <div className="tc-embedded">
          <WellnessTab />
        </div>
      )}

      {editingLog && (
        <WorkoutLogEditor
          log={editingLog}
          schema={schema}
          onSave={updateWorkoutLog}
          onClose={() => setEditingLogId(null)}
        />
      )}
    </div>
  );
}
