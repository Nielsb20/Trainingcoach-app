import { useState, useEffect } from "react";
import { computeHrZones, computePowerZones, computePaceZones, formatDateNL, formatPace, todayStr } from "../lib/calculations";
import CollapsibleCard from "./shared/CollapsibleCard";

/**
 * De waarden waar alle zones op rekenen: hartslag, FTP en drempeltempo.
 *
 * Ze stonden bij Instellingen, ver van de schermen waarop je ziet of ze nog
 * kloppen. Standaard dicht: je past ze zelden aan, en ze staan al in de kop.
 */
export default function ProfielPaneel({ schema, setSchema }) {
  // Tempo typ je als 4:35, niet als 275 seconden. De invoer blijft dus tekst en
  // wordt pas bij het verlaten van het veld omgezet — anders vecht de parser
  // met je vingers terwijl je de dubbele punt nog moet typen.
  const [paceInput, setPaceInput] = useState(() => formatPace(schema.profile?.thresholdPaceSecPerKm) || "");
  useEffect(() => {
    setPaceInput(formatPace(schema.profile?.thresholdPaceSecPerKm) || "");
  }, [schema.profile?.thresholdPaceSecPerKm]);

  function commitPace() {
    const text = paceInput.trim();
    if (!text) {
      setSchema({ ...schema, profile: { ...schema.profile, thresholdPaceSecPerKm: null } });
      return;
    }
    const match = text.match(/^(\d{1,2})[:.,](\d{1,2})$/);
    const seconds = match
      ? Number(match[1]) * 60 + Number(match[2])
      : /^\d+$/.test(text) ? Number(text) : null;   // kaal getal = al seconden per km
    if (!seconds || seconds < 120 || seconds > 1200) {
      setPaceInput(formatPace(schema.profile?.thresholdPaceSecPerKm) || ""); // onbruikbaar: terug naar wat er stond
      return;
    }
    setSchema({ ...schema, profile: { ...schema.profile, thresholdPaceSecPerKm: seconds } });
  }

  const paceZones = schema.profile?.thresholdPaceSecPerKm
    ? computePaceZones(schema.profile.thresholdPaceSecPerKm)
    : null;

  // De server rekent de basislijn uit over de nachten die hij heeft; hier
  // alleen het verschil met wat er is ingevuld, want dat bepaalt of er iets
  // te melden valt.
  const gemetenRust = schema.profile?.restingHrGemeten || null;
  const rustVerschil =
    gemetenRust && schema.profile?.restingHr
      ? Math.abs(gemetenRust.bpm - schema.profile.restingHr)
      : null;

  const profiel = schema.profile || {};
  return (
    <CollapsibleCard
      id="zones-profiel"
      title="Je hartslag, FTP en drempeltempo"
      subtitle={[
        profiel.maxHr ? `max ${profiel.maxHr}` : null,
        profiel.restingHr ? `rust ${profiel.restingHr}` : null,
        profiel.ftp ? `FTP ${profiel.ftp} W` : null,
        profiel.thresholdPaceSecPerKm ? `${formatPace(profiel.thresholdPaceSecPerKm)} per km` : null,
      ].filter(Boolean).join(" · ") || "nog niet ingevuld"}
    >
      <div className="tc-profiel-raster">
        <section aria-label="Hartslag">
          <p className="tc-import-help" style={{ marginTop: 0 }}>
            Met je max. hartslag (en optioneel je rusthartslag, voor een preciezere berekening) kan de
            coach hartslagwaarden interpreteren als zones in plaats van kale bpm-cijfers. Meet je je
            nachten (Garmin), dan staat de gemeten rusthartslag eronder — die loopt mee met je vorm,
            het ingetikte getal niet.
          </p>
          <div className="tc-form-row">
            <div>
              <label className="tc-label" htmlFor="profiel-max">Max. hartslag (bpm)</label>
              <input id="profiel-max"
                className="tc-input tc-mono"
                type="number"
                value={schema.profile?.maxHr ?? ""}
                onChange={(e) => setSchema({ ...schema, profile: { ...schema.profile, maxHr: e.target.value ? Number(e.target.value) : null } })}
                placeholder="bv. 185"
              />
            </div>
            <div>
              <label className="tc-label" htmlFor="profiel-rust">Rust-hartslag (optioneel)</label>
              <input id="profiel-rust"
                className="tc-input tc-mono"
                type="number"
                value={schema.profile?.restingHr ?? ""}
                onChange={(e) => setSchema({ ...schema, profile: { ...schema.profile, restingHr: e.target.value ? Number(e.target.value) : null } })}
                placeholder="bv. 52"
              />
            </div>
          </div>
          {gemetenRust && (
            <div className="tc-inline-note" style={{ marginTop: 8 }}>
              <p style={{ margin: 0 }}>
                {gemetenRust.bron === "slaap" ? "Gemeten tijdens je slaap" : "Gemeten dagwaarde van je horloge"}:{" "}
                <strong className="tc-mono">{gemetenRust.bpm} bpm</strong>{" "}
                (mediaan over {gemetenRust.nachten} {gemetenRust.bron === "slaap" ? "nachten" : "dagen"} in de
                laatste {gemetenRust.vensterDagen} dagen, laagste {gemetenRust.laagste},
                hoogste {gemetenRust.hoogste}).
              </p>
              {gemetenRust.bron !== "slaap" && (
                <p style={{ margin: "6px 0 0" }}>
                  Dit is de rusthartslag die je horloge over het hele etmaal bepaalt, en die kan 's avonds
                  nog zakken. Zodra er genoeg nachten met een echte nachthartslag zijn
                  ({gemetenRust.nachtmetingen} tot nu toe) stapt de basislijn daar vanzelf op over.
                </p>
              )}
              {rustVerschil === null ? (
                <p style={{ margin: "6px 0 0" }}>
                  Je hebt hier nog niets ingevuld. Neem je de meting over, dan rekenen de zones hieronder
                  met je werkelijke hartslagreserve in plaats van alleen met je max.
                </p>
              ) : rustVerschil >= 4 ? (
                <p style={{ margin: "6px 0 0" }}>
                  Dat is {rustVerschil} slagen {gemetenRust.bpm < schema.profile.restingHr ? "lager" : "hoger"} dan
                  wat hier staat. De zones schuiven daardoor ongeveer {Math.round(rustVerschil * 0.3)} bpm op
                  rond zone 3–4; genoeg om een duurrit net in de verkeerde zone te laten vallen.
                </p>
              ) : (
                <p style={{ margin: "6px 0 0" }}>Dat komt overeen met wat je hebt ingevuld — niets te doen.</p>
              )}
              {gemetenRust.bpm !== schema.profile?.restingHr && (
                <button
                  type="button"
                  className="tc-btn tc-btn-ghost tc-btn-sm"
                  style={{ marginTop: 8 }}
                  onClick={() => setSchema({ ...schema, profile: { ...schema.profile, restingHr: gemetenRust.bpm } })}
                >
                  Meting overnemen ({gemetenRust.bpm} bpm)
                </button>
              )}
            </div>
          )}
          {schema.profile?.maxHr && (
            <table className="tc-table" style={{ marginTop: 12 }}>
              <thead><tr><th>Zone</th><th>Naam</th><th>Bereik (bpm)</th></tr></thead>
              <tbody>
                {computeHrZones(schema.profile.maxHr, schema.profile.restingHr).map((z) => (
                  <tr key={z.zone}>
                    <td className="tc-mono">Zone {z.zone}</td>
                    <td>{z.naam}</td>
                    <td className="tc-mono">{z.vanBpm}–{z.totBpm}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section aria-label="FTP">
          <div className="tc-form-row">
            <div>
              <label className="tc-label" htmlFor="profiel-ftp">FTP / drempelvermogen (watt)</label>
              <input id="profiel-ftp"
                className="tc-input tc-mono"
                type="number"
                value={schema.profile?.ftp ?? ""}
                onChange={(e) => setSchema({ ...schema, profile: { ...schema.profile, ftp: e.target.value ? Number(e.target.value) : null } })}
                placeholder="bv. 250"
              />
            </div>
          </div>
          {profiel.ftp && (
            <p className="tc-import-help" style={{ marginTop: 4 }}>
              {profiel.ftpBevestigdOp
                ? `Laatst bevestigd op ${formatDateNL(profiel.ftpBevestigdOp)}.`
                : "Wanneer je deze FTP hebt bevestigd, is niet bekend."}{" "}
              {profiel.ftpBevestigdOp !== todayStr() && (
                <button
                  type="button"
                  className="tc-btn tc-btn-ghost tc-btn-sm"
                  onClick={() => setSchema({ ...schema, profile: { ...schema.profile, ftpBevestigdOp: todayStr() } })}
                >
                  Klopt nog
                </button>
              )}
            </p>
          )}
          <p className="tc-import-help" style={{ marginTop: 4 }}>
            Een nieuwe FTP telt vanaf de dag dat je hem invult. De belasting van eerdere ritten blijft gerekend met de
            FTP van toen. Het weekoverzicht Tijd per zone deelt wel alle weken in met je FTP van nu.
          </p>
          {profiel.ftpHistorie?.length > 1 && (
            <table className="tc-table" style={{ marginTop: 12 }} aria-label="FTP-geschiedenis">
              <thead><tr><th>Geldt vanaf</th><th>FTP</th></tr></thead>
              <tbody>
                {[...profiel.ftpHistorie].reverse().map((h) => (
                  <tr key={h.datum}>
                    <td>{h.datum ? formatDateNL(h.datum) : "eerder"}</td>
                    <td className="tc-mono">{h.ftp} W</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="tc-import-help" style={{ marginTop: 4 }}>
            FTP (Functional Threshold Power) is het vermogen dat je ongeveer een uur kunt volhouden. Dit voedt de vermogenszones hieronder én je belasting en vorm (zie Belasting). Dat zijn dezelfde formules die TrainingPeaks gebruikt, niet door de AI geschat.
          </p>
          {schema.profile?.ftp && (
            <table className="tc-table" style={{ marginTop: 12 }}>
              <thead><tr><th>Zone</th><th>Naam</th><th>Bereik (watt)</th></tr></thead>
              <tbody>
                {computePowerZones(schema.profile.ftp).map((z) => (
                  <tr key={z.zone}>
                    <td className="tc-mono">Zone {z.zone}</td>
                    <td>{z.naam}</td>
                    <td className="tc-mono">{z.vanW}{z.totW ? `–${z.totW}` : "+"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {/* Hardlopen had geen eigen maatstaf en viel terug op de
            hartslagschatting. Drempeltempo is voor een hardloper wat FTP voor
            een wielrenner is. */}
        <section aria-label="Drempeltempo">
          <div className="tc-form-row">
            <div>
              <label className="tc-label" htmlFor="profiel-tempo">Drempeltempo hardlopen (min:sec per km)</label>
              <input id="profiel-tempo"
                className="tc-input tc-mono"
                type="text"
                inputMode="numeric"
                value={paceInput}
                onChange={(e) => setPaceInput(e.target.value)}
                onBlur={commitPace}
                placeholder="bv. 4:35"
              />
            </div>
          </div>
          <p className="tc-import-help" style={{ marginTop: 4 }}>
            Het tempo dat je ongeveer een uur kunt volhouden — de hardloopequivalent van FTP. Hiermee
            worden je hardloopsessies op tempo beoordeeld in plaats van op een hartslagschatting, en
            krijg je de tempozones hieronder. Weet je het niet precies: je tempo over een 10 km-wedstrijd
            zit er dicht bij.
          </p>
          {paceZones && (
            <table className="tc-table" style={{ marginTop: 12 }}>
              <thead><tr><th>Zone</th><th>Naam</th><th>Tempo (per km)</th></tr></thead>
              <tbody>
                {paceZones.map((z) => (
                  <tr key={z.zone}>
                    <td className="tc-mono">Zone {z.zone}</td>
                    <td>{z.naam}</td>
                    {/* Zone 1 heeft geen traagheidsgrens: alles langzamer dan het
                        snelle eind telt als herstel. */}
                    <td className="tc-mono">{z.van ? `${z.tot}–${z.van}` : `langzamer dan ${z.tot}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </CollapsibleCard>
  );
}
