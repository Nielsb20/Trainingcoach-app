import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import SportVerloop from "./SportVerloop";
import CijferTegels from "./shared/CijferTegels";
import ConfirmDeleteButton from "./shared/ConfirmDeleteButton";
import Uitleg from "./shared/Uitleg";
import WeekKop from "./shared/WeekKop";
import { todayStr } from "../lib/calculations";
import { belastingPerWeek, cardioRegel, dagenTussen, duur, getal, maandagVan, snelheidVan, sportenIn, sportVan, sportVoortgang, tempoTekst, wanneer } from "../lib/dashboard";
import { AS, kleurVan, RASTER, TOOLTIP } from "../lib/kleuren";
import { datumKort } from "../lib/uiHelpers";
import useWeken from "../lib/useWeken";

const WEKEN = 12;
const BEWAARD = "voortgang-cardio-sport";
const som = (lijst, veld) => lijst.reduce((s, x) => s + (x[veld] || 0), 0);

/**
 * Voortgang, Cardio, met dezelfde opbouw als Kracht: hoe je week eruitziet, hoe
 * elke sport ervoor staat, hoeveel je per week deed en wat je in die week deed.
 * Met de keuze bovenaan gaat alles over één sport; kilometers wandelen en fietsen
 * bij elkaar zeggen weinig. Een training opent zijn analyse.
 */
export default function CardioOverzicht({ cardioLogs: alleLogs, profiel, onOpenSession, onVerwijder }) {
  const alleSporten = useMemo(() => sportenIn(alleLogs), [alleLogs]);
  const [gekozenSport, setGekozenSport] = useState(() => localStorage.getItem(BEWAARD));
  // Eén sport is altijd die ene; een bewaarde sport kan inmiddels weg zijn.
  const sport = alleSporten.length === 1 ? alleSporten[0] : alleSporten.includes(gekozenSport) ? gekozenSport : null;
  const kiesSport = (s) => {
    setGekozenSport(s);
    if (s) localStorage.setItem(BEWAARD, s); else localStorage.removeItem(BEWAARD);
  };
  const cardioLogs = useMemo(() => (sport ? alleLogs.filter((c) => sportVan(c.type) === sport) : alleLogs), [alleLogs, sport]);
  const [alles, setAlles] = useState(false);
  const vandaag = todayStr();
  const trainingen = useMemo(() => [...cardioLogs].sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : 0)), [cardioLogs]);
  const laatste = trainingen[0];
  const eerste = alleLogs.reduce((min, c) => (c.date < min ? c.date : min), vandaag);
  // Op maandagochtend is deze week leeg; begin bij de week van je laatste training.
  const blad = useWeken({ datums: alleLogs.map((c) => c.date), begin: laatste.date, uit: alles });

  const alleWeken = useMemo(() => {
    const aantal = Math.max(1, Math.round(dagenTussen(maandagVan(eerste), maandagVan(vandaag)) / 7) + 1);
    return belastingPerWeek({ cardioLogs, workoutLogs: [], profiel, vandaag, aantal }).map((w) => {
      const uren = {};
      w.sessies.forEach(({ log, sport: s }) => { if (log.duration_min) uren[s] = (uren[s] || 0) + log.duration_min / 60; });
      return { ...w, uren, minuten: som(w.sessies.map((t) => t.log), "duration_min"), kort: datumKort(w.van) };
    });
  }, [cardioLogs, profiel, vandaag, eerste]);
  const nr = Math.max(0, alleWeken.findIndex((w) => w.van === blad.van));
  const deWeek = alleWeken[nr];
  const week = trainingen.filter((c) => blad.bevat(c.date));
  const ervoor = alleWeken.slice(Math.max(0, nr - 4), nr);
  const normaleTijd = ervoor.length ? som(ervoor, "minuten") / ervoor.length : null;
  const km = som(week, "distance_km");
  const ervoorLogs = ervoor.flatMap((w) => w.sessies.map((t) => t.log));
  const normaleKm = ervoor.length ? som(ervoorLogs, "distance_km") / ervoor.length : null;
  const snelheid = snelheidVan(week);
  const normaleSnelheid = snelheidVan(ervoorLogs);
  const kmPerSport = sportenIn(week)
    .map((s) => ({ s, km: som(week.filter((c) => sportVan(c.type) === s), "distance_km") }))
    .filter((x) => x.km).map((x) => `${getal(x.km, 1)} ${x.s.toLowerCase()}`);

  // De grafiek schuift pas mee als je verder terug bent dan hij laat zien.
  const vanaf = Math.max(0, Math.min(nr, alleWeken.length - WEKEN));
  const weken = alleWeken.slice(vanaf, vanaf + WEKEN);
  const inGrafiek = sportenIn(cardioLogs).filter((s) => weken.some((w) => w.uren[s]));
  const kies = (e) => {
    const w = weken[Number(e?.activeTooltipIndex ?? NaN)];
    if (w) blad.kies(w.van);
  };
  const vanSport = (rij) => (rij.maat === "km" ? `${getal(rij.nu, 1)} km` : duur(rij.nu));
  const verschil = (rij) => {
    if (rij.verschil === null) return "–";
    const v = rij.maat === "km" ? getal(Math.abs(rij.verschil), 1) : duur(Math.abs(rij.verschil));
    if (!/[1-9]/.test(v)) return "gelijk";
    return `${rij.verschil > 0 ? "+" : "−"}${v}${rij.maat === "km" ? " km" : ""}`;
  };

  return (
    <div className="tc-veegbaar" {...blad.veeg}>
      {alleSporten.length > 1 && (
        <div className="tc-subtabs tc-sportkeuze" role="group" aria-label="Sport">
          {[null, ...alleSporten].map((s) => (
            <button key={s || "alles"} className={"tc-subtab" + (s === sport ? " active-event" : "")} aria-pressed={s === sport} onClick={() => kiesSport(s)}>{s || "Alles"}</button>
          ))}
        </div>
      )}
      <WeekKop {...blad} />
      <div key={`${sport}-${blad.van}`} className={"tc-week-blad" + blad.richting}>
        <CijferTegels tegels={sport ? [
          { kleur: "teal", titel: "Trainingen", waarde: week.length, tekst: week.length ? `${duur(deWeek.minuten)}${normaleTijd === null ? "" : `, normaal ${duur(normaleTijd)} per week`}` : "niets gelogd" },
          { kleur: "paars", titel: "Afstand", waarde: getal(km, 1), eenheid: "km", tekst: normaleKm === null ? "in deze week" : `normaal ${getal(normaleKm, 1)} km per week` },
          { kleur: "blauw", titel: sport === "Hardlopen" ? "Tempo" : "Snelheid", waarde: snelheid ? tempoTekst(sport, snelheid) : "–",
            tekst: normaleSnelheid ? `gemiddeld, normaal ${tempoTekst(sport, normaleSnelheid)}` : "gemiddeld" },
          { kleur: "oranje", titel: "Belasting", waarde: deWeek.punten, tekst: deWeek.normaal ? `punten, normaal ${deWeek.normaal} per week` : "punten" },
        ] : [
          { kleur: "teal", titel: "Trainingen", waarde: week.length,
            tekst: sportenIn(week).map((s) => `${week.filter((c) => sportVan(c.type) === s).length}× ${s.toLowerCase()}`).join(", ") || (blad.lopend ? "nog niets gelogd" : "niets gelogd") },
          { kleur: "blauw", titel: "Tijd", waarde: duur(deWeek.minuten), tekst: normaleTijd === null ? "in deze week" : `normaal ${duur(normaleTijd)} per week` },
          { kleur: "paars", titel: "Afstand", waarde: getal(km, 1), eenheid: "km",
            tekst: kmPerSport.join(", ") || "geen afstand gemeten" },
          { kleur: "oranje", titel: "Belasting", waarde: deWeek.punten, tekst: deWeek.normaal ? `punten, normaal ${deWeek.normaal} per week` : "punten" },
        ]} />
      </div>
      <div className="tc-helften">
        {sport ? <SportVerloop key={sport} sport={sport} logs={cardioLogs} vandaag={vandaag} /> : <section aria-label="Je sporten">
          <h2 className="tc-section-title">Je sporten</h2>
          <div className="tc-tabel-tegel">
            <table className="tc-table tc-table-smal">
              <thead><tr><th>Sport</th><th>Laatste 4 weken</th><th>Verschil</th></tr></thead>
              <tbody>
                {sportVoortgang(cardioLogs, vandaag).map((r) => (
                  <tr key={r.sport} className="tc-rij-klik" onClick={() => kiesSport(r.sport)}>
                    <td><button className="tc-link-btn">{r.sport}</button><small>{wanneer(r.datum, vandaag)}</small></td>
                    <td className="tc-mono">{r.aantal ? vanSport(r) : "–"}<small>{r.aantal}×</small></td>
                    <td className="tc-mono">{verschil(r)}{r.verschil !== null && <small>met de 4 weken ervoor</small>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tc-import-help">Klik op een sport om alleen die te zien, met het verloop.</p>
        </section>}
        <section>
          <h2 className="tc-section-title">Tijd per week</h2>
          <div className="tc-chart-wrap tc-chart-klik">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={weken.map((w) => ({ ...w.uren, kort: w.kort }))} margin={{ top: 5, right: 20, left: 0, bottom: 0 }} onClick={kies}>
                <CartesianGrid stroke={RASTER} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="kort" stroke={AS} fontSize={11} minTickGap={16} />
                <YAxis stroke={AS} fontSize={12} allowDecimals={false} unit="u" />
                <Tooltip contentStyle={TOOLTIP} cursor={{ fill: "rgba(255,255,255,.06)" }} labelFormatter={(l) => `Week van ${l}`} formatter={(v, naam) => [duur(v * 60), naam]} />
                {inGrafiek.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
                {inGrafiek.map((s) => (
                  <Bar key={s} dataKey={s} stackId="week" fill={kleurVan(s)} stroke="#17264f" strokeWidth={1} isAnimationActive={false}>
                    {weken.map((w) => <Cell key={w.van} fillOpacity={w.van === blad.van ? 1 : 0.5} />)}
                  </Bar>
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <h2 className="tc-section-title">{alles ? "Alle trainingen" : blad.lopend ? "Trainingen van deze week" : `Trainingen, week van ${datumKort(blad.van)}`}</h2>
          {!alles && !week.length && <p className="tc-import-help">Geen {sport ? sport.toLowerCase() : "cardio"} in deze week.{" "}
            {laatste.date < blad.van && <button className="tc-link-btn" onClick={() => blad.kies(maandagVan(laatste.date))}>Naar je laatste training</button>}
          </p>}
          <div key={alles ? "alles" : blad.van} className={"tc-trainingen tc-week-blad" + blad.richting}>
            {(alles ? trainingen : week).map((c) => (
              <div className="tc-training" key={c.id}>
                <button className="tc-training-open" title="Bekijk de analyse" onClick={() => onOpenSession?.(c.id)}>
                  <strong style={{ color: kleurVan(sportVan(c.type)) }}>{datumKort(c.date)}</strong>
                  <span>{c.type}<small>{cardioRegel(c)}</small></span>
                </button>
                <ConfirmDeleteButton onConfirm={() => onVerwijder(c.id)} title="Deze training verwijderen" />
              </div>
            ))}
          </div>
          {(alles || trainingen.length > week.length) && (
            <button className="tc-link-btn" onClick={() => setAlles(!alles)}>{alles ? "Toon per week" : `Toon alle ${trainingen.length} trainingen`}</button>
          )}
        </section>
      </div>
      <Uitleg begrippen={["belasting", "rpe"]} />
    </div>
  );
}
