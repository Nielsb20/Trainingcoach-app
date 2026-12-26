import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AS, KLEUR, RASTER, TOOLTIP } from "../../lib/kleuren";
import { metTeken, vormNaam } from "../../lib/uiHelpers";

const kort = (d) => new Date(d + "T12:00:00").toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });

const asDatum = (d) => new Date(d + "T12:00:00").toLocaleDateString("nl-NL", { day: "numeric", month: "short" });

/** Eén zin over waar je planning op uitkomt; het belangrijkste eerst. */
export function vooruitTekst({ dagen, evenement, gevuldTot, teVeel }) {
  const zinnen = [];
  if (teVeel) {
    zinnen.push(`Van ${kort(teVeel.van)} tot en met ${kort(teVeel.tot)} staat er ongeveer ${teVeel.totaal} punten gepland; je bent nu ongeveer ${teVeel.gewend} per week gewend. Dat is een grote stap.`);
  }
  if (evenement) {
    zinnen.push(evenement.zeker
      ? `Volgens je planning begin je aan ${evenement.naam} met een vorm van ${metTeken(evenement.vorm)} (${vormNaam(evenement.vorm)}).`
      : `Je planning is nog niet gevuld tot ${evenement.naam}, dus over je vorm op die dag valt nog niets te zeggen.`);
  } else if (gevuldTot) {
    const laagste = dagen.slice(1).reduce((a, b) => (b.vorm < a.vorm ? b : a));
    zinnen.push(`Je laagste punt is ${kort(laagste.date)}: ${metTeken(laagste.vorm)} (${vormNaam(laagste.vorm)}).`);
  }
  if (!gevuldTot) zinnen.push("Er staat nog niets gepland, dus de lijn laat alleen zien hoe je uitrust.");
  return zinnen.join(" ");
}

function Uitleg({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div style={{ ...TOOLTIP, padding: "8px 12px", fontSize: 13 }}>
      <strong>{kort(d.date)}</strong><br />
      Vorm {metTeken(d.vorm)}, {vormNaam(d.vorm)}<br />
      {d.punten ? `Die dag ongeveer ${d.punten} punten${d.schets ? " (voorlopig)" : ""}` : "Niets gepland"}
      {d.evenement && <><br />{d.evenement}</>}
    </div>
  );
}

/** Met welke vorm je elke dag begint als je je planning uitvoert. */
export default function VormVooruit({ vooruit }) {
  const { dagen } = vooruit;
  const waarden = dagen.map((d) => d.vorm);
  // Altijd "in balans" in beeld, anders oogt een schommeling van twee punten als een afgrond.
  const bereik = [Math.floor(Math.min(-12, ...waarden) / 5) * 5, Math.ceil(Math.max(10, ...waarden) / 5) * 5];
  return (
    <>
      <p className="tc-import-help">{vooruitTekst(vooruit)}</p>
      <ResponsiveContainer width="100%" height={190}>
        <LineChart data={dagen} margin={{ top: 16, right: 16, left: -16, bottom: 0 }}>
          <CartesianGrid stroke={RASTER} strokeDasharray="3 3" />
          <XAxis dataKey="date" tickFormatter={asDatum} stroke={AS} fontSize={12} minTickGap={34} />
          <YAxis stroke={AS} fontSize={12} domain={bereik} tickFormatter={metTeken} />
          <Tooltip content={<Uitleg />} />
          <ReferenceLine y={0} stroke={AS} />
          {dagen.filter((d) => d.evenement).map((d) => (
            <ReferenceLine key={d.date} x={d.date} stroke={KLEUR.paars} strokeWidth={2} label={{ value: d.evenement.slice(0, 18), fill: "#fff", fontSize: 12, position: "insideTopRight" }} />
          ))}
          <Line type="monotone" dataKey="vorm" name="Vorm" stroke={KLEUR.teal} strokeWidth={2} dot={{ r: 3, fill: KLEUR.teal }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <p className="tc-import-help">Een schatting uit je geplande trainingen. Hoe je slaapt kan hij niet voorspellen.</p>
    </>
  );
}
