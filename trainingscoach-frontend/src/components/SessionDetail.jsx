import { useState, useEffect } from "react";
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import { X, Loader2, TrendingDown, Flag } from "lucide-react";
import * as api from "../api/client";
import CoachOordeel from "./shared/CoachOordeel";
import RpeKeuze from "./shared/RpeKeuze";
import Route from "./shared/Route";
import Stat from "./shared/Stat";
import { routePunten } from "../lib/dashboard";
import { komma } from "../lib/uiHelpers";
import { AS, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";
import { formatDateNL, subTypesFor, surfacesFor } from "../lib/calculations";
import Uitleg from "./shared/Uitleg";

const TWEEDE_LIJN = [
  { veld: "gemVermogen", naam: "Vermogen", eenheid: "W", kleur: KLEUR.paars },
  { veld: "gemSnelheidKmu", naam: "Snelheid", eenheid: "km/u", kleur: KLEUR.teal },
  { veld: "gemCadans", naam: "Cadans", eenheid: "", kleur: KLEUR.blauw },
  { veld: "hoogte", naam: "Hoogte", eenheid: "m", kleur: KLEUR.grijs },
];

const formatDuration = (min) => {
  if (!min) return "–";
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h > 0 ? `${h}u ${m}m` : `${m}m`;
};

/**
 * Everything about one session, in a panel over the app.
 *
 * The numbers come from the server rather than being recomputed here, so what
 * you read on screen is exactly what the coach is handed — no chance of the
 * two drifting apart.
 */
export default function SessionDetail({ sessionId, onClose, onRpe }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fiets, setFiets] = useState("");
  const [ondergrond, setOndergrond] = useState("");
  const [gekozenLijn, setGekozenLijn] = useState(null);
  const [labelBusy, setLabelBusy] = useState(false);

  async function load() {
    const d = await api.getSessionDetail(sessionId);
    setData(d);
    setFiets(d.sessie?.subType || "");
    setOndergrond(d.sessie?.surface || "");
    return d;
  }

  useEffect(() => {
    setLoading(true);
    load()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [sessionId]);

  if (loading) {
    return (
      <div className="tc-detail-overlay" onClick={onClose}>
        <div className="tc-detail-panel" onClick={(e) => e.stopPropagation()}>
          <div className="tc-import-help" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Loader2 className="spin" size={15} /> Analyse laden…
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="tc-detail-overlay" onClick={onClose}>
        <div className="tc-detail-panel" onClick={(e) => e.stopPropagation()}>
          <div className="tc-error"><span>{error}</span></div>
          <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={onClose}>Sluiten</button>
        </div>
      </div>
    );
  }

  const { sessie, berekend, zones, vermogenscurve, drift, vergelijking, evenement } = data;
  const sneller =
    berekend.gemSnelheidKmu && vergelijking.gemSnelheidEerder
      ? Math.round((berekend.gemSnelheidKmu - vergelijking.gemSnelheidEerder) * 10) / 10
      : null;

  // Binnen gereden of met de hand gelogd: dan is er geen route.
  const route = Boolean(routePunten(data.route));
  const heeftVerloop = sessie.profile?.length > 0;
  // Naast je hartslag één tweede lijn; met alles tegelijk is de grafiek niet te lezen.
  const lijnen = heeftVerloop ? TWEEDE_LIJN.filter((l) => sessie.profile.some((p) => p[l.veld] != null)) : [];
  const lijn = lijnen.find((l) => l.veld === gekozenLijn) || lijnen[0];

  return (
    <div className="tc-detail-overlay" onClick={onClose}>
      <div className="tc-detail-panel" onClick={(e) => e.stopPropagation()}>
        <div className="tc-detail-head">
          <div>
            <h2 className="tc-title" style={{ marginBottom: 2 }}>
              {evenement ? evenement.name : sessie.type}
            </h2>
            <span className="tc-history-detail">
              {formatDateNL(sessie.date)}
              {evenement ? ` · ${sessie.type}` : ""}
              {vergelijking.fiets ? ` · ${vergelijking.fiets}` : ""}
              {vergelijking.ondergrond ? ` · ${vergelijking.ondergrond}` : ""}
              {sessie.notes && !evenement ? ` · ${sessie.notes}` : ""}
            </span>
          </div>
          <button className="tc-icon-btn" onClick={onClose}><X size={18} /></button>
        </div>

        {evenement && (
          <div className="tc-chiprow">
            <span className="tc-hint-badge tc-badge-event">
              <Flag size={12} style={{ verticalAlign: "middle" }} /> {evenement.type || "evenement"}
              {evenement.target ? ` · doel: ${evenement.target}` : ""}
            </span>
          </div>
        )}

        {/* Twee losse vragen. Welke fiets verklaart snelheid altijd — een
            mountainbike is ook op asfalt trager dan een racefiets. Waar je
            reed verklaart er nog eens bovenop, maar alleen als je er echt het
            bos mee in bent geweest. Ze in één keuze persen was de fout.
            Allebei achteraf te zetten, want de import weet het meestal niet. */}
        {subTypesFor(sessie.type).length > 0 || surfacesFor(sessie.type).length > 0 ? (
          <div className="tc-chiprow" style={{ alignItems: "center", gap: 10 }}>
            {subTypesFor(sessie.type).length > 0 && (
              <>
                <label className="tc-label" style={{ margin: 0 }}>Fiets</label>
                <select
                  className="tc-input"
                  style={{ width: "auto" }}
                  value={fiets}
                  disabled={labelBusy}
                  onChange={async (e) => {
                    const nieuwe = e.target.value;
                    setFiets(nieuwe);
                    setLabelBusy(true);
                    try {
                      await api.setCardioSubType(sessie.id, nieuwe || null);
                      await load();
                    } finally {
                      setLabelBusy(false);
                    }
                  }}
                >
                  <option value="">Niet opgegeven</option>
                  {subTypesFor(sessie.type).map((s) => <option key={s.id} value={s.id}>{s.naam}</option>)}
                </select>
              </>
            )}
            <label className="tc-label" style={{ margin: 0 }}>Ondergrond</label>
            <select
              className="tc-input"
              style={{ width: "auto" }}
              value={ondergrond}
              disabled={labelBusy}
              onChange={async (e) => {
                const nieuwe = e.target.value;
                setOndergrond(nieuwe);
                setLabelBusy(true);
                try {
                  await api.setCardioSurface(sessie.id, nieuwe || null);
                  await load();
                } finally {
                  setLabelBusy(false);
                }
              }}
            >
              <option value="">Niet opgegeven</option>
              {surfacesFor(sessie.type).map((s) => <option key={s.id} value={s.id}>{s.naam}</option>)}
            </select>
            {labelBusy && <Loader2 size={14} className="tc-spin" />}
          </div>
        ) : null}

        <div className="tc-card">
          <RpeKeuze sessieId={sessie.id} waarde={sessie.rpe} vraag="Hoe zwaar voelde het?" onBewaard={() => { load(); onRpe?.(); }} />
          {berekend.rpeNormaal != null && sessie.rpe != null && (
            <p className="tc-import-help">
              Vergelijkbare trainingen gaf je gemiddeld een {komma(berekend.rpeNormaal)}.
              {sessie.rpe - berekend.rpeNormaal >= 1.5 && " Deze voelde dus zwaarder dan normaal, vaak een teken dat je nog moe was."}
            </p>
          )}
        </div>

        {/* ------------------------------ key figures ------------------------------ */}
        <div className="tc-detail-stats">
          <Stat label="Afstand" value={sessie.distance_km ? `${komma(sessie.distance_km)} km` : "–"} />
          <Stat label="Tijd" value={formatDuration(sessie.duration_min)} />
          <Stat label="Snelheid" value={berekend.gemSnelheidKmu ? `${komma(berekend.gemSnelheidKmu)} km/u` : "–"} />
          <Stat label="Hartslag" value={sessie.avg_hr ? `${sessie.avg_hr}/${sessie.max_hr || "–"}` : "–"} unit="bpm" />
          <Stat label={sessie.power_estimated ? "Vermogen (geschat)" : "Vermogen"} value={sessie.avg_power ? `${sessie.avg_power}` : "–"} unit={sessie.weighted_avg_power ? `W · NP ${sessie.weighted_avg_power}` : "W"} />
          {sessie.avg_cadence && <Stat label="Cadans" value={sessie.avg_cadence} unit={sessie.max_cadence ? `max ${sessie.max_cadence}` : ""} />}
          <Stat label="W/kg" value={berekend.wattPerKg ?? "–"} unit={berekend.gewichtKg ? `bij ${komma(berekend.gewichtKg)} kg` : ""} />
          <Stat label="Belasting" value={berekend.tss ?? "–"} unit={berekend.intensiteitsfactor ? `punten · IF ${komma(berekend.intensiteitsfactor)}` : "punten"} />
          <Stat label="Hoogte" value={sessie.elevation_gain_m ? `↑${sessie.elevation_gain_m} m` : "–"} />
        </div>

        {berekend.variabiliteit && berekend.variabiliteit >= 1.1 && (
          <p className="tc-import-help">
            Variabiliteit {berekend.variabiliteit}: het vermogen wisselde sterk — kenmerkend voor
            intervallen, sprints of een heuvelachtig parcours.
          </p>
        )}

        {/* -------------------------------- drift --------------------------------- */}
        {drift && (
          <div className={"tc-card" + (drift.verschilBpm >= 5 ? " tc-warning-box" : "")}>
            <div className="tc-card-head">
              <span className="tc-ex-name">
                <TrendingDown size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
                Verloop over de sessie
              </span>
            </div>
            <p className="tc-history-detail">
              Eerste helft {drift.eersteHelftHartslag} bpm
              {drift.eersteHelftVermogen ? ` bij ${drift.eersteHelftVermogen} W` : ""} · tweede helft{" "}
              {drift.tweedeHelftHartslag} bpm
              {drift.tweedeHelftVermogen ? ` bij ${drift.tweedeHelftVermogen} W` : ""}
            </p>
            <p className="tc-import-help">
              {drift.verschilBpm >= 5
                ? `Je hartslag liep ${drift.verschilBpm} slagen op${
                    drift.tweedeHelftVermogen && drift.eersteHelftVermogen && drift.tweedeHelftVermogen < drift.eersteHelftVermogen
                      ? " terwijl je vermogen daalde — een duidelijk teken van vermoeidheid richting het einde."
                      : ". Let op of dit door het terrein kwam of door vermoeidheid."
                  }`
                : "Je hartslag bleef stabiel over de sessie — een teken dat de inspanning goed vol te houden was."}
            </p>
          </div>
        )}

        {/* -------------------------------- profile -------------------------------- */}
        {(route || heeftVerloop) && (
          <div className={route && heeftVerloop ? "tc-helften tc-helften-gelijk tc-route-duo" : undefined}>
            {route && (
              <div className="tc-chart-wrap tc-route">
                <h3>Route</h3>
                <Route polyline={data.route} />
              </div>
            )}
            {heeftVerloop && (
              <div className="tc-chart-wrap tc-chart-vul">
                <h3>Verloop</h3>
                {lijnen.length > 1 && (
                  <div className="tc-subtabs tc-lijnkeuze" role="group" aria-label="Tweede lijn">
                    {lijnen.map((l) => (
                      <button key={l.veld} className={"tc-subtab" + (l === lijn ? " active-event" : "")} aria-pressed={l === lijn} onClick={() => setGekozenLijn(l.veld)}>{l.naam}</button>
                    ))}
                  </div>
                )}
                <div>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={sessie.profile} margin={{ top: 5, right: lijn ? 0 : 16, left: -12, bottom: 0 }}>
                      <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                      <XAxis dataKey="tMin" type="number" domain={[0, "dataMax"]} stroke={AS} fontSize={11} unit="m" tickFormatter={Math.round} minTickGap={10} />
                      <YAxis yAxisId="hr" stroke={KLEUR.oranje} fontSize={12} domain={["auto", "auto"]} />
                      {lijn && <YAxis yAxisId="pw" orientation="right" stroke={lijn.kleur} fontSize={12} domain={["auto", "auto"]} />}
                      <Tooltip contentStyle={TOOLTIP} labelFormatter={(m) => `${komma(m)} min`}
                        formatter={(v, naam) => [`${komma(Math.round(v * 10) / 10)} ${naam === "Hartslag" ? "bpm" : lijn?.eenheid ?? ""}`, naam]} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Line yAxisId="hr" type="monotone" dataKey="gemHartslag" stroke={KLEUR.oranje} strokeWidth={2} dot={false} isAnimationActive={false} name="Hartslag" connectNulls />
                      {lijn && <Line yAxisId="pw" type="monotone" dataKey={lijn.veld} stroke={lijn.kleur} strokeWidth={2} dot={false} isAnimationActive={false} name={lijn.naam} connectNulls />}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        )}

        {/* --------------------------------- zones --------------------------------- */}
        {zones.beschikbaar ? (
          <>
            <h3 className="tc-section-title">Tijd per zone</h3>
            {zones.hartslag && (
              <div className="tc-chart-wrap">
                <ResponsiveContainer width="100%" height={170}>
                  <BarChart data={zones.hartslag} layout="vertical">
                    <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                    <XAxis type="number" stroke={AS} fontSize={11} unit="m" />
                    <YAxis type="category" dataKey="naam" stroke={AS} fontSize={11} width={95} />
                    <Tooltip contentStyle={TOOLTIP}
                      formatter={(v) => [`${v} min`, "tijd"]} />
                    <Bar dataKey="minuten" fill={KLEUR.oranje} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </>
        ) : (
          zones.redenOntbreekt && <p className="tc-import-help">{zones.redenOntbreekt}</p>
        )}

        {/* ------------------------------ comparison ------------------------------- */}
        {vergelijking.aantalVergelijkbaar > 0 && (
          <>
            <h3 className="tc-section-title">Vergeleken met eerder</h3>
            <p className="tc-import-help">
              {vergelijking.aantalVergelijkbaar} eerdere sessie(s) van vergelijkbare afstand
              {vergelijking.klimPerKm !== null && <>, gesorteerd op vergelijkbaar klimwerk (deze rit: {vergelijking.klimPerKm} hm/km)</>}.
              {/* Alleen over de ritten waar het parcours het toelaat: een gemiddelde
                  over vlak én heuvelachtig is een getal waar niets uit volgt. */}
              {sneller !== null && (
                <> Je gemiddelde snelheid lag {Math.abs(sneller)} km/u {sneller >= 0 ? "hoger" : "lager"} dan
                  het gemiddelde van {vergelijking.snelheidVergelijkbaarMet ?? vergelijking.aantalVergelijkbaar} rit(ten)
                  over vergelijkbaar terrein ({vergelijking.gemSnelheidEerder} km/u).</>
              )}
            </p>

            {vergelijking.fietsWaarschuwing && (
              <div className="tc-warning-box">{vergelijking.fietsWaarschuwing}</div>
            )}
            {vergelijking.ondergrondWaarschuwing && (
              <div className="tc-warning-box">{vergelijking.ondergrondWaarschuwing}</div>
            )}
            {vergelijking.terreinWaarschuwing && (
              <div className="tc-warning-box">{vergelijking.terreinWaarschuwing}</div>
            )}

            <div className="tc-import-table">
              <table className="tc-table">
                <thead>
                  <tr>
                    <th>Datum</th><th>Fiets</th><th>Ondergrond</th><th>Afstand</th><th>↑ hm</th><th>hm/km</th>
                    <th>Snelheid</th><th>Gem. HR</th><th>Vermogen</th><th>NP</th><th>W/kg</th>
                  </tr>
                </thead>
                <tbody>
                  {vergelijking.sessies.map((s) => (
                    // Een rit over duidelijk ander terrein blijft staan — hij is
                    // qua vermogen nog steeds bruikbaar — maar is als zodanig
                    // herkenbaar, zodat de snelheid niet als appels met appels leest.
                    <tr key={s.id} className={s.terreinVergelijkbaar === false || !s.zelfdeFiets || !s.zelfdeOndergrond ? "tc-row-disabled" : ""}>
                      <td>{formatDateNL(s.datum)}</td>
                      <td>
                        {s.fiets || "–"}
                        {!s.zelfdeFiets && (
                          <span className="tc-hint-badge tc-badge-warning" style={{ marginLeft: 6 }}>andere fiets</span>
                        )}
                      </td>
                      <td>
                        {s.ondergrond || "–"}
                        {s.zelfdeFiets && !s.zelfdeOndergrond && (
                          <span className="tc-hint-badge tc-badge-warning" style={{ marginLeft: 6 }}>andere ondergrond</span>
                        )}
                      </td>
                      <td className="tc-mono">{s.afstandKm} km</td>
                      <td className="tc-mono">{s.hoogtemeters != null ? `${s.hoogtemeters} m` : "–"}</td>
                      <td className="tc-mono">
                        {s.klimPerKm != null ? s.klimPerKm : "–"}
                        {s.terreinVergelijkbaar === false && (
                          <span className="tc-hint-badge tc-badge-warning" style={{ marginLeft: 6 }}>ander terrein</span>
                        )}
                      </td>
                      <td className="tc-mono">{s.snelheidKmu ? `${s.snelheidKmu} km/u` : "–"}</td>
                      <td className="tc-mono">{s.gemHartslag ?? "–"}</td>
                      <td className="tc-mono">{s.gemVermogen ? `${s.gemVermogen} W` : "–"}</td>
                      <td className="tc-mono">{s.genormaliseerdVermogen ? `${s.genormaliseerdVermogen} W` : "–"}</td>
                      <td className="tc-mono">{s.wattPerKg ?? "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* ------------------------------ power curve ------------------------------ */}
        {vermogenscurve && vermogenscurve.length > 0 && (
          <>
            <h3 className="tc-section-title">Beste vermogen in deze sessie</h3>
            <div className="tc-chart-wrap">
              <ResponsiveContainer width="100%" height={180}>
                <LineChart data={vermogenscurve}>
                  <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                  <XAxis dataKey="label" stroke={AS} fontSize={11} />
                  <YAxis stroke={AS} fontSize={12} unit="W" />
                  <Tooltip contentStyle={TOOLTIP} />
                  <Line type="monotone" dataKey="watt" stroke={KLEUR.paars} strokeWidth={2} dot={{ r: 3 }} name="Watt" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </>
        )}

        <Uitleg begrippen={["belasting", "intensiteit", "np", "wattPerKg", "cadans", "hartslagzones", "besteVermogen", "klimmen", "rpe"]} />

        <CoachOordeel key={sessie.id} bewaard={data.feedback} vraag={(force) => api.getSessionFeedback(sessionId, force)}
          uitleg="Vraag de coach om deze sessie te beoordelen. Hij kijkt naar het verloop, de zones en je eerdere sessies van vergelijkbare afstand — met de hoogtemeters erbij, zodat een tragere tijd op een zwaarder parcours niet als vormverlies leest." />
      </div>
    </div>
  );
}
