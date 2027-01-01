import { useState, useEffect, useRef } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { todayStr, computeSessionRpe } from "../lib/calculations";
import { komma, zonderVannacht } from "../lib/uiHelpers";
import BelastingWeken from "./BelastingWeken";
import BelastingUitleg from "./shared/BelastingUitleg";
import CijferTegels from "./shared/CijferTegels";
import WorkoutLogEditor from "./WorkoutLogEditor";
import CardioOverzicht from "./CardioOverzicht";
import KrachtOverzicht from "./KrachtOverzicht";
import AnalyseTab from "./AnalyseTab";
import WeightTab from "./WeightTab";
import WellnessTab from "./WellnessTab";
import { minutenAlsDuur } from "../lib/recovery";
import WeekTab from "./WeekTab";
import useVorm from "../lib/useVorm";
import { AS, KLEUR, RASTER, TOOLTIP } from "../lib/kleuren";

const ONDERTITEL = {
  week: "je week op een rij",
  kracht: "je week en je oefeningen", cardio: "je week en je sporten", belasting: "je vorm en belasting",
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

export default function GeschiedenisTab({ schema, workoutLogs, cardioLogs, weightLogs, updateWorkoutLog, deleteWorkoutLog, deleteCardioLog, onOpenSession, onOpenKracht, addWeightLog, deleteWeightLog, sub: subVanBuiten, onSubChange, setSchema, schemaBewaard, onPlanning, onWandeling }) {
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
  const [editingLogId, setEditingLogId] = useState(null);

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

      {sub === "week" && <WeekTab cardioLogs={cardioLogs} workoutLogs={workoutLogs} profiel={schema.profile} onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} onPlanning={onPlanning} onWandeling={onWandeling} />}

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
            <CardioOverzicht cardioLogs={cardioLogs} profiel={schema.profile} onOpenSession={onOpenSession} onVerwijder={deleteCardioLog} />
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
              <p className="tc-import-help">
                {`Je fitheid van ${komma(vorm.ctl)} bestaat uit cardio ${komma(vorm.fitheidUit.cardio)}, kracht ${komma(vorm.fitheidUit.kracht)} en actief overdag ${komma(vorm.fitheidUit.actiefOverdag)}. Een gelogde wandeling hoort bij cardio.`}
              </p>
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
                  Klussen en andere drukke dagen tellen ook mee, standaard voor de helft.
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
              <BelastingWeken cardioLogs={cardioLogs} workoutLogs={workoutLogs} profiel={schema.profile} onWandeling={onWandeling} onOpenSession={onOpenSession} onOpenKracht={onOpenKracht} />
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
