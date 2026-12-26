import { useCallback, useEffect, useState } from "react";
import { Loader2, Minus, Play, Plus } from "lucide-react";
import * as api from "../api/client";
import BlokkenGrafiek from "./shared/BlokkenGrafiek";
import WorkoutFilePanel from "./shared/WorkoutFilePanel";
import { toSegments, rememberedWatts, rememberWatts } from "../lib/ergRide";
import { FTP_TEST, STANDAARD_TRAININGEN } from "../lib/standaardTrainingen";
import { baseSportOf, formatDateNL, toDateStr, todayStr } from "../lib/calculations";

const DAGEN_VOORUIT = 14;

/**
 * Alles wat je op de slimme trainer kunt starten, op één plek: wat er gepland
 * staat, vrij fietsen, en een paar vaste trainingen.
 *
 * @param cardioLogs  alleen om te merken dat er een rit bij is gekomen; dan kan
 *                    een geplande training zijn afgevinkt
 */
export default function IndoorTab({ ftp, cardioLogs, onStart }) {
  const [gepland, setGepland] = useState(null);
  const [fout, setFout] = useState("");
  const [watt, setWatt] = useState(() => rememberedWatts(ftp));
  const vandaag = todayStr();

  const laad = useCallback(async () => {
    const tot = new Date(vandaag + "T00:00:00");
    tot.setDate(tot.getDate() + DAGEN_VOORUIT);
    try {
      const { plans } = await api.getPlannedRange(vandaag, toDateStr(tot));
      setGepland(plans.filter((p) => p.status === "gepland" && !p.inPauze && p.discipline !== "kracht" && baseSportOf(p.type) === "Fietsen"));
      setFout("");
    } catch (err) {
      // Vrij fietsen en de vaste trainingen blijven dan gewoon bruikbaar.
      setGepland([]);
      setFout(err.message);
    }
  }, [vandaag]);
  useEffect(() => { laad(); }, [laad, cardioLogs]);

  function zetWatt(waarde) {
    const w = Math.min(1000, Math.max(30, waarde));
    setWatt(w);
    rememberWatts(w);
  }

  return (
    <div className="tc-indoor">
      <h1 className="tc-title">Indoor training <em>op je slimme trainer</em></h1>
      <p className="tc-sub">Rij in ERG-modus op je slimme trainer: de trainer houdt het vermogen vast, jij trapt.</p>

      <div className="tc-indoor-raster">
      <div>
      <section className="tc-card tc-tile-teal">
        <h2 className="tc-day-name">Vrij fietsen</h2>
        <p className="tc-import-help">Rijden op een vast vermogen, zo lang je wilt. Tijdens de rit kun je het aanpassen.</p>
        <div className="tc-actionbar tc-indoor-vrij">
          <button className="tc-btn tc-btn-ghost" aria-label="5 watt minder" onClick={() => zetWatt(watt - 5)}><Minus size={16} /></button>
          <strong className="tc-mono tc-indoor-watt">{watt} W</strong>
          <button className="tc-btn tc-btn-ghost" aria-label="5 watt meer" onClick={() => zetWatt(watt + 5)}><Plus size={16} /></button>
          <button className="tc-btn tc-btn-cardio" onClick={() => onStart(null)}><Play size={16} /> Start vrije rit</button>
        </div>
      </section>

      <section className="tc-card tc-tile-paars" aria-label="FTP-test">
        <div className="tc-card-head">
          <h2 className="tc-day-name">FTP-test</h2>
          <button className="tc-btn tc-btn-cardio" onClick={() => onStart(FTP_TEST)}><Play size={16} /> Start test</button>
        </div>
        <p className="tc-import-help">
          Vijf minuten inrijden, daarna wordt het elke minuut zwaarder tot je niet meer kunt. Met uitrijden ben je
          ongeveer 25 minuten bezig. Je ziet daarna je nieuwe FTP{ftp ? ` naast de ${ftp} W van nu` : ""} en kunt hem meteen overnemen.
        </p>
        <p className="tc-import-help">Doe hem uitgerust. Sla hem over als je ziek of geblesseerd bent, en stop bij pijn op de borst of duizeligheid.</p>
      </section>
      </div>

      <section>
      <h2 className="tc-day-name tc-indoor-kop">Gepland</h2>
      {fout && <p className="tc-warning-box">De planning is niet op te halen: {fout}</p>}
      {gepland === null && <p className="tc-import-help"><Loader2 size={14} className="tc-spin" /> Laden…</p>}
      {gepland?.length === 0 && !fout && <p className="tc-import-help">Geen fietstrainingen gepland in de komende twee weken.</p>}
      {gepland?.map((p) => (
        <Training key={p.id} naam={p.type} kop={p.date === vandaag ? "Vandaag" : formatDateNL(p.date)}
          uitleg={p.description} structuur={p.structuur} ftp={ftp} onStart={() => onStart(p)}>
          {/* Zonder blokken valt er niets te rijden: hier laat je ze maken en
              keur je ze goed, net als in de planning. */}
          {!p.structuur && <WorkoutFilePanel plan={p} onChanged={laad} />}
        </Training>
      ))}

      </section>
      </div>

      <NaarStrava cardioLogs={cardioLogs} />

      <h2 className="tc-day-name tc-indoor-kop">Standaardtrainingen</h2>
      <div className="tc-raster">
      {STANDAARD_TRAININGEN.map((t) => (
        <Training key={t.naam} kleur={kleurVoorZwaarte(t.structuur)} naam={t.naam} uitleg={t.uitleg} structuur={t.structuur} ftp={ftp}
          onStart={() => onStart({ type: t.naam, structuur: t.structuur })} />
      ))}
      </div>
    </div>
  );
}

/** Ritten die nog niet op Strava staan. Leeg, en dus onzichtbaar, zolang alles goed gaat. */
function NaarStrava({ cardioLogs }) {
  const [status, setStatus] = useState(null);
  const [ritten, setRitten] = useState([]);
  const [bezig, setBezig] = useState(null);
  const [melding, setMelding] = useState("");

  const laad = useCallback(async () => {
    try {
      const [s, u] = await Promise.all([api.getStravaStatus(), api.getStravaUploads()]);
      setStatus(s);
      setRitten(u.ritten);
    } catch { /* bijzaak op dit scherm: dan staat het blok er niet */ }
  }, []);
  useEffect(() => { laad(); }, [laad, cardioLogs]);

  async function stuur(id) {
    setBezig(id);
    setMelding("");
    try {
      const { activityId } = await api.uploadToStrava(id);
      setMelding(activityId ? "De rit staat op Strava." : "Strava is de rit nog aan het verwerken. Kijk over een minuut nog eens.");
    } catch (err) {
      setMelding(`Naar Strava sturen is niet gelukt: ${err.message}`);
    }
    setBezig(null);
    laad();
  }

  if (!status?.connected || (!ritten.length && !melding)) return null;
  return (
    <section className="tc-card" aria-label="Nog niet op Strava">
      <h2 className="tc-day-name">Nog niet op Strava</h2>
      {melding && <p className="tc-import-help" role="status">{melding}</p>}
      {!status.canUpload && (
        <p className="tc-import-help">Uploaden vraagt een extra toestemming. <a href="/api/strava/authorize">Verbind Strava opnieuw</a>.</p>
      )}
      {ritten.map((r) => (
        <div className="tc-actionbar tc-indoor-rit" key={r.id}>
          <span>{r.naam || "Rit"} <span className="tc-today-meta">{formatDateNL(r.date)} · {Math.round(r.minuten)} min</span></span>
          {status.canUpload && (
            <button className="tc-btn tc-btn-ghost tc-btn-sm" disabled={bezig !== null} onClick={() => stuur(r.id)}>
              {bezig === r.id && <Loader2 size={14} className="tc-spin" />} Naar Strava
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

/** Hoe zwaarder het zwaarste blok, hoe warmer de tegel: van teal naar rood. */
function kleurVoorZwaarte(structuur) {
  const top = Math.max(...structuur.map((b) => b.aanPctFtp ?? b.pctFtp));
  if (top < 60) return "teal";
  if (top < 80) return "blauw";
  if (top < 95) return "paars";
  return top <= 105 ? "oranje" : "rood";
}

function Training({ naam, kop, uitleg, structuur, ftp, onStart, kleur = "blauw", children }) {
  // Zonder FTP klopt de vorm nog steeds; alleen de watts zijn dan onbekend, en
  // het ritscherm vraagt er bij het starten om.
  const segments = structuur ? toSegments(structuur, ftp || 100) : null;
  const minuten = segments && Math.round(segments.reduce((sum, s) => sum + s.seconds, 0) / 60);
  return (
    <section className={`tc-card tc-indoor-training tc-tile-${kleur}`} aria-label={naam}>
      <div className="tc-card-head">
        <div>
          {kop && <span className="tc-today-meta tc-mono">{kop}</span>}
          <h3 className="tc-ex-name">{naam}{minuten && <span className="tc-today-meta"> · {minuten} min</span>}</h3>
        </div>
        {segments && <button className="tc-btn tc-btn-cardio" onClick={onStart}><Play size={16} /> Start</button>}
      </div>
      {uitleg && <p className="tc-import-help">{uitleg}</p>}
      {segments && <BlokkenGrafiek segments={segments} ftp={ftp || 100} klein />}
      {children}
    </section>
  );
}
