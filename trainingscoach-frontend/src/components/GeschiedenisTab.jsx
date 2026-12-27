import { useState, useEffect, useMemo, useRef, Fragment } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { TrendingUp, Search, Loader2 } from "lucide-react";
import ConfirmDeleteButton from "./shared/ConfirmDeleteButton";
import { formatDateNL, todayStr, computeAvgSpeedKmh, computeForm, getWeightAtDate, computeSessionRpe, subTypeLabel, surfaceLabel } from "../lib/calculations";
import { dagKort, komma, timeOfDayLabel, zonderVannacht } from "../lib/uiHelpers";
import BelastingWeken from "./BelastingWeken";
import BelastingUitleg from "./shared/BelastingUitleg";
import CijferTegels from "./shared/CijferTegels";
import WorkoutLogEditor from "./WorkoutLogEditor";
import KrachtOverzicht from "./KrachtOverzicht";
import AnalyseTab from "./AnalyseTab";
import WeightTab from "./WeightTab";
import WellnessTab from "./WellnessTab";
import { minutenAlsDuur } from "../lib/recovery";
import WeekTab from "./WeekTab";
import WeekKop from "./shared/WeekKop";
import * as api from "../api/client";
import useVorm from "../lib/useVorm";
import useWeken from "../lib/useWeken";
import { sportenIn, sportVan } from "../lib/dashboard";
import { AS, kleurVan, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";
import Uitleg from "./shared/Uitleg";

const ONDERTITEL = {
  week: "je week op een rij",
  kracht: "je week en je oefeningen", cardio: "al je sessies", belasting: "je vorm en belasting",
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
      <h3 className="tc-tegelkop">Herstel per meting</h3>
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
        {zonderVannacht(herstel, todayStr()) && "Vannacht is nog niet binnen, dus dit is de nacht ervoor. Je vorm is tot die tijd voorlopig. "}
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

  // Een wandeling van 5 km na een rit van 60 km leek in één lijn op een inzinking.
  // Elke sport heeft daarom zijn eigen lijn, en je kunt er één uitkiezen.
  const sporten = useMemo(() => sportenIn(cardioLogs), [cardioLogs]);
  const [gekozenSport, setGekozenSport] = useState(null);
  const sport = sporten.includes(gekozenSport) ? gekozenSport : null;
  const zichtbareLogs = sport ? cardioLogs.filter((c) => sportVan(c.type) === sport) : cardioLogs;
  const [alleCardio, setAlleCardio] = useState(false);
  const datums = cardioLogs.map((c) => c.date);
  // Op maandagochtend is deze week leeg; begin bij de week van je laatste sessie.
  const blad = useWeken({ datums, begin: datums.reduce((max, d) => (d > max ? d : max), ""), uit: alleCardio });
  const tabelLogs = alleCardio ? zichtbareLogs : zichtbareLogs.filter((c) => blad.bevat(c.date));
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

      {sub === "week" && <WeekTab cardioLogs={cardioLogs} workoutLogs={workoutLogs} profiel={schema.profile} onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} onPlanning={onPlanning} />}

      {sub === "kracht" && (
        <div>
          {workoutLogs.length === 0 ? (
            <div className="tc-empty"><p>Nog geen krachtdata gelogd.</p></div>
          ) : (
            <KrachtOverzicht workoutLogs={workoutLogs} onOpenKracht={onOpenKracht} onBewerk={setEditingLogId} onVerwijder={deleteWorkoutLog} />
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
              <div className="tc-veegbaar" {...blad.veeg}>
              {!alleCardio && <WeekKop {...blad} />}
              <div key={alleCardio ? "alles" : blad.van} className={"tc-tabel-tegel tc-table-scroll tc-week-blad" + blad.richting}>
              {tabelLogs.length === 0 ? (
                <p className="tc-import-help">Geen {sport ? `sessies ${sport.toLowerCase()}` : "cardio"} in deze week.</p>
              ) : (
              <table className="tc-table">
                <thead><tr><th>Datum</th><th className="tc-breed">Moment</th><th>Type</th><th>Duur</th><th>Afstand</th><th className="tc-breed">Gem./Max HR</th><th className="tc-breed">Snelheid</th><th className="tc-breed">Vermogen</th><th className="tc-breed">Cadans</th><th className="tc-breed">Hoogte</th><th></th><th></th></tr></thead>
                <tbody>
                  {tabelLogs.map((c) => (
                    <Fragment key={c.id}>
                      <tr>
                        <td>{alleCardio ? formatDateNL(c.date) : dagKort(c.date)}</td>
                        <td className="tc-breed">{c.timeOfDay ? timeOfDayLabel(c.timeOfDay) : "–"}</td>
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
                          {/* Op een telefoon vallen die kolommen weg, zodat de tabel past en je kunt vegen. */}
                          <div className="tc-table-sublabel tc-smal">
                            {[c.avg_hr && `${c.avg_hr} bpm`, computeAvgSpeedKmh(c.distance_km, c.duration_min) && `${komma(computeAvgSpeedKmh(c.distance_km, c.duration_min))} km/u`, c.avg_power && `${c.avg_power} W`].filter(Boolean).join(" · ")}
                          </div>
                        </td>
                        <td className="tc-mono">
                          {c.duration_min ? `${komma(c.duration_min)} min` : "–"}
                          {c.total_duration_min && c.total_duration_min > c.duration_min ? ` (${komma(c.total_duration_min)})` : ""}
                        </td>
                        <td className="tc-mono">{c.distance_km ? `${komma(c.distance_km)} km` : "–"}</td>
                        <td className="tc-mono tc-breed">{c.avg_hr ? `${c.avg_hr}` : "–"}{c.max_hr ? ` / ${c.max_hr} bpm` : (c.avg_hr ? " bpm" : "")}</td>
                        <td className="tc-mono tc-breed">{computeAvgSpeedKmh(c.distance_km, c.duration_min) ? `${komma(computeAvgSpeedKmh(c.distance_km, c.duration_min))} km/u` : "–"}</td>
                        <td className="tc-mono tc-breed">
                          {c.avg_power ? `${c.avg_power}` : "–"}{c.max_power ? ` / ${c.max_power} W` : (c.avg_power ? " W" : "")}
                          {c.weighted_avg_power ? ` (NP ${c.weighted_avg_power})` : ""}
                          {c.avg_power && getWeightAtDate(weightLogs, c.date) ? ` · ${komma((c.avg_power / getWeightAtDate(weightLogs, c.date)).toFixed(1))} W/kg` : ""}
                        </td>
                        <td className="tc-mono tc-breed">{c.avg_cadence ? `${c.avg_cadence}` : "–"}{c.max_cadence ? ` / ${c.max_cadence}` : ""}</td>
                        <td className="tc-mono tc-breed">{c.elevation_gain_m ? `↑${c.elevation_gain_m}m` : "–"}{c.elevation_loss_m ? ` ↓${c.elevation_loss_m}m` : ""}</td>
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
              )}
              </div>
              </div>
              {(alleCardio || zichtbareLogs.length > tabelLogs.length) && (
                <button className="tc-link-btn" onClick={() => setAlleCardio(!alleCardio)}>{alleCardio ? "Toon per week" : `Toon alle ${zichtbareLogs.length} sessies`}</button>
              )}
              <Uitleg begrippen={["cadans", "np", "wattPerKg"]} />
            </>
          )}
        </div>
      )}

      {sub === "belasting" && (
        <>
          {!trainingLoadSeries && !schema.profile?.ftp && !schema.profile?.maxHr ? (
            <div className="tc-empty">
              <p>Vul je FTP en/of max. hartslag in bij <button className="tc-link-btn" onClick={() => setSub("analyse")}>Zones en FTP</button> om je belasting te berekenen.</p>
            </div>
          ) : !trainingLoadSeries ? (
            <div className="tc-empty"><p>Nog geen trainingen om belasting uit te berekenen.</p></div>
          ) : (
            <>
              <div className="tc-blokkop tc-vormkop"><h2>Je vorm</h2></div>
              {/* Van links naar rechts een som, in de kleuren van de lijnen eronder; onder de -10 wordt vorm rood. */}
              <CijferTegels tegels={[
                { kleur: "paars", titel: "Fitheid", waarde: komma(vorm.ctl), tekst: "gemiddelde van 42 dagen" },
                { kleur: "teal", titel: "Vermoeidheid", waarde: `−${komma(vorm.atl)}`, tekst: "gemiddelde van 7 dagen" },
                { kleur: "blauw", titel: "Herstel", waarde: vorm.herstel ? metPlus(vorm.herstel.punten) : "–", tekst: !vorm.herstel ? "telt nog niet mee" : zonderVannacht(vorm.herstel, todayStr()) ? "nog zonder vannacht" : "uit je nachten" },
                { kleur: vorm.totaal < -10 ? "rood" : "oranje", titel: "Vorm", waarde: metPlus(vorm.totaal), tekst: "alles samen" },
              ]} />
              <div className="tc-helften tc-helften-gelijk">
                <div className="tc-chart-wrap tc-chart-vul">
                  <h3>Verloop</h3>
                  <div>
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={recentLoadSeries} margin={{ top: 5, right: 16, left: -12, bottom: 0 }}>
                          <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                          <XAxis dataKey="label" stroke={AS} fontSize={11} minTickGap={28} interval="preserveStartEnd" />
                          <YAxis stroke={AS} fontSize={12} />
                          <Tooltip contentStyle={TOOLTIP} />
                          <Legend wrapperStyle={{ fontSize: 12 }} />
                          <Line type="monotone" dataKey="ctl" stroke={KLEUR.paars} strokeWidth={2} dot={false} isAnimationActive={false} name="Fitheid" />
                          <Line type="monotone" dataKey="atl" stroke={KLEUR.teal} strokeWidth={2} dot={false} isAnimationActive={false} name="Vermoeidheid" />
                          <Line type="monotone" dataKey="tsb" stroke={KLEUR.oranje} strokeWidth={2} dot={false} isAnimationActive={false} name="Vorm uit training" />
                        </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <HerstelOpbouw herstel={vorm.herstel} onHerstel={() => setSub("herstel")} />
              </div>
              <details className="tc-import-help tc-uitleg">
                <summary>Hoe worden fitheid, vermoeidheid, herstel en vorm berekend?</summary>
                <p>
                  Fitheid is je gemiddelde belasting per dag over ongeveer zes weken, vermoeidheid over ongeveer een week. Recente dagen tellen zwaarder.
                  {zonderRpe > 0 && ` ${zonderRpe} krachttraining${zonderRpe === 1 ? "" : "en"} zonder duur of RPE ${zonderRpe === 1 ? "telt" : "tellen"} mee met wat voor jou gewoon is, zodra je er drie volledig hebt ingevuld.`}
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
              <BelastingWeken cardioLogs={cardioLogs} workoutLogs={workoutLogs} profiel={schema.profile} onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} />
              <BelastingUitleg />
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
