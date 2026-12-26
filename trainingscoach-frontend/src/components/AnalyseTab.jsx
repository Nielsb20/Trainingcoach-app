import { useState, useEffect } from "react";
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import { Loader2 } from "lucide-react";
import * as api from "../api/client";
import ProfielPaneel from "./ProfielPaneel";
import CijferTegels from "./shared/CijferTegels";
import { AS, KLEUR, RASTER, TOOLTIP, ZONE_COLORS } from "../lib/kleuren";

// One colour per zone, cool (easy) to warm (hard), so the stacked bars read
// as intensity at a glance.

function formatMinutes(min) {
  if (!min) return "0m";
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h > 0 ? `${h}u ${m}m` : `${m}m`;
}

/**
 * Zone distribution and power curve.
 *
 * Rendered inside the Geschiedenis tab as its "Zones en FTP" subtab, hence
 * `embedded`: there it sits under that tab's own title and a second <h1>
 * would just repeat the tab name back at you.
 */
export default function AnalyseTab({ embedded = false, schema, setSchema, schemaBewaard }) {
  const [sub, setSub] = useState("zones");
  return (
    <div>
      {!embedded && <h1 className="tc-title">Zones en FTP</h1>}
      <ProfielPaneel schema={schema} setSchema={setSchema} />
      <div className="tc-subtabs">
        <button className={"tc-subtab" + (sub === "zones" ? " active-cardio" : "")} onClick={() => setSub("zones")}>
          Zoneverdeling
        </button>
        <button className={"tc-subtab" + (sub === "power" ? " active-event" : "")} onClick={() => setSub("power")}>
          Vermogenscurve
        </button>
      </div>

      {sub === "zones" && <ZoneDistribution versie={schemaBewaard} />}
      {sub === "power" && <PowerCurve versie={schemaBewaard} />}
    </div>
  );
}

/* ------------------------------ zones ---------------------------------- */

// `versie` loopt op zodra een gewijzigde hartslag of FTP is opgeslagen. De server
// deelt de weken in, dus pas dan heeft opnieuw ophalen zin. Het oude beeld blijft
// zolang staan; anders springt de pagina terwijl je hierboven typt.
function ZoneDistribution({ versie }) {
  const [metric, setMetric] = useState("hr");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let actueel = true;
    setError("");
    api
      .getZoneDistribution(12, metric)
      .then((d) => actueel && setData(d))
      .catch((e) => actueel && setError(e.message));
    return () => { actueel = false; };
  }, [metric, versie]);

  function kies(m) {
    if (m === metric) return;
    setData(null);
    setMetric(m);
  }

  if (error) return <div className="tc-error"><span>{error}</span></div>;
  if (!data) return <Loading />;

  return (
    <div>
      <p className="tc-sub" style={{ marginTop: -8 }}>
        Hoeveel tijd je per week in elke zone doorbracht. Voor gepolariseerd trainen wil je veel in
        zone 1–2 en een kleiner deel in zone 4–5, met relatief weinig in het middengebied.
      </p>

      <div className="tc-subtabs">
        <button className={"tc-subtab" + (metric === "hr" ? " active-strength" : "")} onClick={() => kies("hr")}>
          Hartslag
        </button>
        <button className={"tc-subtab" + (metric === "power" ? " active-event" : "")} onClick={() => kies("power")}>
          Vermogen
        </button>
      </div>

      {!data.available && (
        <div className="tc-empty">
          <p>{data.reason || "Nog geen gegevens met zone-informatie."}</p>
          {data.zones && (
            <p className="tc-empty-hint">
              Zones zijn ingesteld, maar er zijn nog geen sessies met detaildata. Synchroniseer met Strava —
              die data wordt bij het importeren berekend.
            </p>
          )}
        </div>
      )}

      {data.available && (
        <>
          <div className="tc-chiprow">
            {data.zones.map((z, i) => (
              <span key={z.zone} className="tc-hint-badge tc-zone-badge" style={{ borderColor: ZONE_COLORS[i] }}>
                Z{z.zone} {z.naam} · {z.van}{z.tot ? `–${z.tot}` : "+"}
              </span>
            ))}
          </div>

          <div className="tc-chart-wrap">
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={data.weken.map((w) => {
                const row = { week: w.week.replace(/^\d+-/, "") };
                w.zones.forEach((z) => { row[`Z${z.zone}`] = z.minuten; });
                return row;
              })}>
                <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
                <XAxis dataKey="week" stroke={AS} fontSize={11} />
                <YAxis stroke={AS} fontSize={12} unit="m" />
                <Tooltip
                  contentStyle={TOOLTIP}
                  formatter={(value, name) => [formatMinutes(value), name]}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {data.zones.map((z, i) => (
                  <Bar key={z.zone} dataKey={`Z${z.zone}`} stackId="a" fill={ZONE_COLORS[i]} name={`Z${z.zone} ${z.naam}`} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>

          <p className="tc-import-help">
            Gebaseerd op {data.sessiesMetData} van {data.totaalSessies} sessies — alleen sessies met
            gedetailleerde data tellen mee. Pas je je max. hartslag of FTP aan, dan worden alle weken
            automatisch opnieuw ingedeeld.
          </p>
        </>
      )}
    </div>
  );
}

/* --------------------------- power curve -------------------------------- */

function PowerCurve({ versie }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let actueel = true;
    setError("");
    api.getPowerCurve(90).then((d) => actueel && setData(d)).catch((e) => actueel && setError(e.message));
    return () => { actueel = false; };
  }, [versie]);

  if (error) return <div className="tc-error"><span>{error}</span></div>;
  if (!data) return <Loading />;
  if (!data.available) return <div className="tc-empty"><p>{data.reason}</p></div>;

  return (
    <div>
      <p className="tc-sub" style={{ marginTop: -8 }}>
        Je beste gemiddelde vermogen over elke tijdsduur. De korte kant zegt iets over je sprint, de
        lange kant over je duurvermogen. Ligt de recente lijn onder je aller-tijden lijn, dan heb je
        die inspanning simpelweg nog niet geleverd in deze periode — dat is niet per se vormverlies.
      </p>

      <CijferTegels tegels={[
        data.ftpSchatting
          ? { kleur: "paars", titel: "Geschatte FTP", waarde: data.ftpSchatting.ftp, eenheid: "W", tekst: data.ftpSchatting.basis }
          : { kleur: "paars", titel: "Geschatte FTP", waarde: "–", tekst: `geen zware inspanning in ${data.dagenRecent} dagen` },
        data.ingevuldeFtp && { kleur: "oranje", titel: "Ingevulde FTP", waarde: data.ingevuldeFtp, eenheid: "W" },
        { kleur: "teal", titel: "Sessies met vermogen", waarde: data.sessies },
      ]} />

      {data.ftpSchatting && data.ingevuldeFtp && Math.abs(data.ftpSchatting.ftp - data.ingevuldeFtp) > 15 && (
        <div className="tc-warning-box">
          Je ingevulde FTP ({data.ingevuldeFtp} W) wijkt af van wat je vermogensdata suggereert
          ({data.ftpSchatting.ftp} W). Overweeg de waarde bovenaan dit scherm bij te werken —
          die voedt ook je vermogenszones en de TSS-berekening.
        </div>
      )}

      {!data.ftpSchatting && (
        <p className="tc-import-help">
          Je FTP is alleen te schatten uit een rit waarin je minstens 20 minuten bijna voluit ging. Uit rustige ritten
          en tempoblokken komt altijd een te laag getal. Tot die tijd geldt wat je zelf hebt ingevuld. Wil je het zeker
          weten, doe dan de FTP-test bij Indoor training.
        </p>
      )}

      <div className="tc-duo">
      <div className="tc-chart-wrap">
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={data.punten}>
            <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
            <XAxis dataKey="label" stroke={AS} fontSize={12} />
            <YAxis stroke={AS} fontSize={12} unit="W" />
            <Tooltip contentStyle={TOOLTIP} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line type="monotone" dataKey="altijd" stroke={KLEUR.paars} strokeWidth={2} dot={{ r: 3 }} name="Beste ooit" connectNulls />
            <Line type="monotone" dataKey="recent" stroke={KLEUR.teal} strokeWidth={2} dot={{ r: 3 }} name={`Laatste ${data.dagenRecent} dagen`} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="tc-tabel-tegel">
      <table className="tc-table">
        <thead><tr><th>Duur</th><th>Beste ooit</th><th>Recent</th><th>W/kg (ooit)</th></tr></thead>
        <tbody>
          {data.punten.map((p) => (
            <tr key={p.duurSeconden}>
              <td className="tc-mono">{p.label}</td>
              <td className="tc-mono">{p.altijd ? `${p.altijd} W` : "–"}</td>
              <td className="tc-mono">{p.recent ? `${p.recent} W` : "–"}</td>
              <td className="tc-mono">{p.altijdWattPerKg ? `${p.altijdWattPerKg}` : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="tc-import-help" style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <Loader2 className="spin" size={15} /> Laden…
    </div>
  );
}
