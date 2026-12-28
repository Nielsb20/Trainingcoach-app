import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import ActiefDetail from "./ActiefDetail";
import BelastingLijst from "./shared/BelastingLijst";
import { todayStr } from "../lib/calculations";
import { belastingPerWeek, duur } from "../lib/dashboard";
import { AS, kleurVan, RASTER, TOOLTIP } from "../lib/kleuren";
import { datumKort } from "../lib/uiHelpers";
import useDagactiviteit from "../lib/useDagactiviteit";
import useVeeg from "../lib/useVeeg";

/** Belasting per week, met ernaast de trainingen van de week die je aanklikt. */
export default function BelastingWeken({ cardioLogs, workoutLogs, profiel, onOpenSession, onOpenKracht }) {
  const vandaag = todayStr();
  const weken = useMemo(() => belastingPerWeek({ cardioLogs, workoutLogs, profiel, vandaag }), [cardioLogs, workoutLogs, profiel, vandaag]);
  const [gekozen, setGekozen] = useState(weken.length - 1);
  const week = weken[gekozen];
  const actief = useDagactiviteit()(week.van, week.tot);
  const [toonActief, setToonActief] = useState(false);
  const sporten = [...new Set(weken.flatMap((w) => Object.keys(w.perSport)))];
  const data = weken.map((w) => ({ ...w.perSport, kort: datumKort(w.van) }));
  const [richting, setRichting] = useState("");
  const blader = (n) => {
    if (!weken[gekozen + n]) return;
    setRichting(n < 0 ? " tc-week-terug" : " tc-week-verder");
    setGekozen(gekozen + n);
  };
  const veeg = useVeeg({ naarRechts: () => blader(-1), naarLinks: () => blader(1) });
  const kies = (e) => {
    const i = Number(e?.activeTooltipIndex ?? NaN);
    if (!weken[i]) return;
    setRichting("");
    setGekozen(i);
  };
  return (
    <section>
      <div className="tc-blokkop">
        <h2>Belasting per week</h2>
        <span className="tc-import-help">Klik op een week om te zien waar die uit bestaat.</span>
      </div>
      <div className="tc-helften tc-helften-gelijk tc-veegbaar" {...veeg}>
        <div className="tc-chart-wrap tc-chart-klik tc-chart-vul">
          <div>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 5, right: 12, left: -12, bottom: 0 }} onClick={kies}>
                <CartesianGrid stroke={RASTER} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="kort" stroke={AS} fontSize={11} minTickGap={16} />
                <YAxis stroke={AS} fontSize={12} />
                <Tooltip contentStyle={TOOLTIP} cursor={{ fill: "rgba(255,255,255,.06)" }} labelFormatter={(l) => `Week van ${l}`} formatter={(v, naam) => [`${v} punten`, naam]} />
                {sporten.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
                {sporten.map((s) => (
                  <Bar key={s} dataKey={s} stackId="week" fill={kleurVan(s)} stroke="#17264f" strokeWidth={1} isAnimationActive={false}>
                    {data.map((d, i) => <Cell key={d.kort} fillOpacity={i === gekozen ? 1 : 0.5} />)}
                  </Bar>
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <section className="tc-tabel-tegel tc-weektegel" aria-label="Trainingen van de week">
          <div className="tc-weektegel-kop">
            <div>
              <h3>{week.lopend ? "Deze week" : `Week van ${datumKort(week.van)}`}</h3>
              <span className="tc-history-detail">{week.normaal ? `normaal ${week.normaal} punten per week` : `${datumKort(week.van)} tot en met ${datumKort(week.tot)}`}</span>
            </div>
            <span className="tc-weekkeuze">
              <button className="tc-btn tc-btn-ghost tc-btn-sm" aria-label="Vorige week" disabled={gekozen === 0} onClick={() => blader(-1)}><ChevronLeft size={14} /></button>
              <button className="tc-btn tc-btn-ghost tc-btn-sm" aria-label="Volgende week" disabled={week.lopend} onClick={() => blader(1)}><ChevronRight size={14} /></button>
            </span>
          </div>
          <div key={week.van} className={"tc-week-blad" + richting}>
            <BelastingLijst week={week} onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} />
            {actief && (
              <button className="tc-actief-regel" onClick={() => setToonActief(true)}>
                <span>Actief overdag, {duur(actief.minuten)}<small>telt nog niet mee in je belasting en vorm</small></span>
                <b>{actief.punten}</b>
              </button>
            )}
          </div>
        </section>
      </div>
      {toonActief && actief && <ActiefDetail actief={actief} van={week.van} tot={week.tot} lopend={week.lopend} onClose={() => setToonActief(false)} />}
    </section>
  );
}
