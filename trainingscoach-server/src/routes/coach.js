"use strict";

const express = require("express");
const { db } = require("../db/db");
const { getFullSchema } = require("./schema");
const { serializeWorkoutLogs } = require("./workoutLogs");
const { serialize: serializeCardioLog } = require("./cardioLogs");
const { getUpcomingPlan, getRecentDeclines, getRecentMoves, getPlanVersusGedaan, resolveDate } = require("./planned");
const { getGoals } = require("./schemaProposal");
const { vormOp } = require("../lib/vorm");
const { dagactiviteit } = require("../lib/dagactiviteit");
const { vermogenVoorCoach } = require("../lib/vermogen");
const { weekGrens } = require("../lib/planBelasting");
const { pauzesVoorCoach } = require("../lib/pauze");
const { gevoelPerRit } = require("../lib/gevoel");
const { metWandelhartslag } = require("../lib/wandelHartslag");
const { plusDagen, vormVooruit } = require("../lib/vormVooruit");
const { recenteOordelen } = require("../lib/sessieOordeel");
const calc = require("../lib/calculations");
const { buildCoachSystemPrompt } = require("../lib/coachPrompt");
const { callCoachModel, describeProvider, beschikbareModellen } = require("../lib/llmProvider");
const { controleerVoorstel, zonderOnterechteNul } = require("../lib/coachControle");
const { normalizeBlokplan, huidigBlokplan } = require("../lib/blokplan");

const router = express.Router();

function stripJsonFences(text) {
  return text.replace(/^```json\s*/i, "").replace(/^```\s*/, "").replace(/```\s*$/, "").trim();
}

function timeOfDayLabel(id) {
  const map = { ochtend: "Ochtend", middag: "Middag", avond: "Avond" };
  return map[id] || null;
}

/**
 * Assembles everything the coach is shown for a consultation.
 *
 * Split out of runCoachConsultation so it can be inspected without calling a
 * language model: what the coach does or does not know is the thing worth
 * testing, and it is invisible from the outside otherwise.
 */
/** Keeps one field of an earlier answer short enough to be worth carrying. */
function shorten(text, max) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

// How much of the conversation travels with a new question. Five exchanges is
// enough for "and what if I move that?" to mean something, without turning
// every consultation into a re-read of the whole month.
const CONVERSATION_TURNS = 5;
const CONVERSATION_DAYS = 21;

/**
 * The recent conversation, oldest first.
 *
 * Each consultation used to be a single, isolated call: the question went to
 * the model with a pile of training data and nothing else, so a follow-up like
 * "why did you suggest that?" had no referent and the coach quietly answered
 * something plausible instead. The answers were stored all along — they were
 * just never given back.
 *
 * Automatic runs are included and labelled as such. The coach said those
 * things too, and "you told me to take it easy this week" refers to them just
 * as much as to an answer the athlete asked for.
 */
function getRecentConversation(limit = CONVERSATION_TURNS) {
  const cutoff = new Date(calc.todayStr() + "T00:00:00");
  cutoff.setDate(cutoff.getDate() - CONVERSATION_DAYS);

  const rows = db
    .prepare("SELECT * FROM coach_history WHERE date >= ? ORDER BY date DESC LIMIT ?")
    .all(cutoff.toISOString(), limit);

  return rows
    .reverse() // oldest first: a conversation reads forwards
    .map((r) => {
      const cardio = r.cardio_voorstel_json ? JSON.parse(r.cardio_voorstel_json) : [];
      const kracht = r.kracht_voorstel_json ? JSON.parse(r.kracht_voorstel_json) : [];
      return {
        datum: r.date.slice(0, 10),
        // null for an automatic run — that is the difference between something
        // the athlete raised and something the app brought up by itself.
        vraagVanDeCliënt: r.question,
        aanleiding: r.trigger_type === "handmatig" ? null : r.trigger_reason || r.trigger_type,
        jouwAnalyse: shorten(r.analyse, 400),
        jouwTips: (r.tips_json ? JSON.parse(r.tips_json) : []).slice(0, 3).map((t) => shorten(t, 160)),
        jouwWaarschuwing: shorten(r.waarschuwing, 200),
        jouwVoorstellen: [
          ...cardio.map((p) => `${p.dag}: ${p.type} — ${shorten(p.invulling, 120)}`),
          ...kracht.map((p) => `${p.dag} (${p.schemaDag}): ${shorten(p.invulling, 120)}`),
        ].slice(0, 8),
      };
    });
}

/** De doelen zoals de sporter ze invulde, zonder lege velden; null als er niets staat. */
function doelenVoorCoach() {
  const g = getGoals() || {};
  const doelen = {
    doel: g.goal,
    nadruk: g.focus,
    blessuresEnBeperkingen: g.limitations,
    krachtdagenPerWeek: g.strengthDaysPerWeek,
    cardiodagenPerWeek: g.cardioDaysPerWeek,
    minutenPerKrachttraining: g.sessionMinutes,
    beschikbareWeekdagen: g.availableWeekdays?.length ? g.availableWeekdays : null,
    materiaal: g.equipment,
    ervaring: g.experience,
    overig: g.notes,
  };
  const ingevuld = Object.entries(doelen).filter(([, v]) => v !== null && v !== undefined && v !== "");
  return ingevuld.length ? { ...Object.fromEntries(ingevuld), bijgewerktOp: g.updatedAt?.slice(0, 10) ?? null } : null;
}

function buildCoachPayload({ question = null } = {}) {
  const schema = getFullSchema();
  const workoutLogs = serializeWorkoutLogs(
    db.prepare("SELECT * FROM workout_logs ORDER BY date DESC, created_at DESC").all()
  );
  const cardioLogs = metWandelhartslag(
    db.prepare("SELECT * FROM cardio_logs ORDER BY date DESC, created_at DESC").all().map(serializeCardioLog)
  );
  const weightLogs = db.prepare("SELECT * FROM weight_logs ORDER BY date ASC").all();
  const wellnessLogs = db.prepare("SELECT * FROM wellness_logs ORDER BY date DESC LIMIT 28").all();
  const events = db.prepare("SELECT * FROM events ORDER BY date ASC").all();

  const hrZones = schema.profile.maxHr ? calc.computeHrZones(schema.profile.maxHr, schema.profile.restingHr) : null;
  const upcomingEvents = events.filter((e) => calc.daysUntil(e.date) >= 0).slice(0, 5);
  const cardioHistorySummary = calc.computeCardioHistorySummary(cardioLogs);
  const strengthHistorySummary = calc.computeStrengthHistorySummary(workoutLogs, weightLogs.at(-1)?.weight_kg ?? null);
  const vorm = vormOp();
  const trainingLoadSeries = vorm?.reeks ?? null;
  const currentLoad = trainingLoadSeries ? trainingLoadSeries[trainingLoadSeries.length - 1] : null;
  const loadWeekAgo = trainingLoadSeries && trainingLoadSeries.length > 7 ? trainingLoadSeries[trainingLoadSeries.length - 8] : null;

  let weightSummary = null;
  if (weightLogs.length > 0) {
    const sorted = [...weightLogs].sort((a, b) => (a.date > b.date ? 1 : -1));
    const latest = sorted[sorted.length - 1];
    const cutoff = new Date(calc.todayStr() + "T00:00:00");
    cutoff.setDate(cutoff.getDate() - 56);
    const cutoffStr = calc.toDateStr(cutoff);
    const older = sorted.filter((w) => w.date <= cutoffStr);
    const reference = older.length > 0 ? older[older.length - 1] : sorted[0];
    weightSummary = {
      huidigGewichtKg: latest.weight_kg,
      huidigVetpercentage: latest.body_fat_pct,
      datumLaatsteMeting: latest.date,
      gewichtCa8WekenGeleden: reference.id !== latest.id ? reference.weight_kg : null,
      verschilKg: reference.id !== latest.id ? Math.round((latest.weight_kg - reference.weight_kg) * 10) / 10 : null,
    };
  }

  // Strength context. The combined load knows how heavy a session was, not that
  // it was legs, and that decides whether intervals make sense the next day.
  let krachtcontext = null;
  if (workoutLogs.length > 0) {
    const today = calc.todayStr();
    const daysBetween = (a, b) =>
      Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000);
    const last = workoutLogs[0];
    const within = (days) => workoutLogs.filter((l) => daysBetween(l.date, today) <= days);

    krachtcontext = {
      dagenSindsLaatste: daysBetween(last.date, today),
      laatsteSessie: {
        datum: last.date,
        dag: last.dayName,
        moment: last.timeOfDay ? timeOfDayLabel(last.timeOfDay) : null,
        oefeningen: last.exercises.map((e) => e.name),
        rpe: last.rpe ?? null,
        durationMin: last.durationMin ?? null,
        sRpe: calc.computeSessionRpe(last),
      },
      sessiesLaatste7Dagen: within(7).length,
      sessiesLaatste28Dagen: within(28).length,
      // sRPE = duur x RPE, de gangbare maat voor krachtbelasting. Alleen
      // beschikbaar als de cliënt beide invult.
      sRpeLaatste7Dagen: within(7).map(calc.computeSessionRpe).filter(Boolean).reduce((a, b) => a + b, 0) || null,
      sRpeVorige7Dagen:
        within(14).filter((l) => daysBetween(l.date, today) > 7)
          .map(calc.computeSessionRpe).filter(Boolean).reduce((a, b) => a + b, 0) || null,
    };
  }

  // Recovery context: recent nights plus a baseline to compare against, so the
  // coach can spot "resting HR up / HRV down versus normal" rather than being
  // handed absolute numbers it has no reference for.
  let herstel = null;
  if (wellnessLogs.length > 0) {
    const avg = (rows, key) => {
      const vals = rows.map((r) => r[key]).filter((v) => v !== null && v !== undefined);
      return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
    };
    const recent = wellnessLogs.slice(0, 7);
    const baseline = wellnessLogs.slice(7, 28);
    const gemetenRust = calc.computeRestingHrBaseline(wellnessLogs);
    herstel = {
      // Twee verschillende metingen, bewust niet samengevoegd. nachthartslag
      // is het gemiddelde over het slaapvenster en ligt vast zodra de nacht
      // voorbij is; rusthartslag is Garmin's dagwaarde en kan gedurende de dag
      // nog zakken als de cliënt een uur stilzit.
      rusthartslagGemetenIn: gemetenRust?.bron === "slaap" ? "slaap" : "hele etmaal",
      gemetenBasislijn: gemetenRust
        ? {
            waarde: gemetenRust.bpm,
            bron: gemetenRust.bron,
            nachten: gemetenRust.nachten,
            vensterDagen: gemetenRust.vensterDagen,
          }
        : null,
      // De zones hieronder zijn met dit getal gerekend. Loopt het uit de pas
      // met de meting, dan rekent de coach met zones die niet meer kloppen —
      // en dan is dat het eerste dat benoemd moet worden.
      rusthartslagInProfielVoorZones: schema.profile.restingHr ?? null,
      laatste7Dagen: {
        gemNachthartslag: avg(recent, "sleeping_hr"),
        gemRusthartslag: avg(recent, "resting_hr"),
        gemHrvMs: avg(recent, "hrv_ms"),
        gemSlaapMinuten: avg(recent, "sleep_minutes"),
        gemSlaapscore: avg(recent, "sleep_score"),
        gemDiepeSlaapMinuten: avg(recent, "deep_sleep_min"),
        gemRemSlaapMinuten: avg(recent, "rem_sleep_min"),
        gemAdemhaling: avg(recent, "respiration_avg"),
      },
      basislijn8tot28Dagen: baseline.length
        ? {
            gemNachthartslag: avg(baseline, "sleeping_hr"),
            gemRusthartslag: avg(baseline, "resting_hr"),
            gemHrvMs: avg(baseline, "hrv_ms"),
            gemSlaapMinuten: avg(baseline, "sleep_minutes"),
            gemDiepeSlaapMinuten: avg(baseline, "deep_sleep_min"),
            gemRemSlaapMinuten: avg(baseline, "rem_sleep_min"),
            gemAdemhaling: avg(baseline, "respiration_avg"),
          }
        : null,
      recenteDagen: wellnessLogs.slice(0, 7).map((w) => ({
        datum: w.date,
        nachthartslag: w.sleeping_hr,
        rusthartslag: w.resting_hr,
        hrv_ms: w.hrv_ms,
        slaap_minuten: w.sleep_minutes,
        diepe_slaap_minuten: w.deep_sleep_min,
        rem_slaap_minuten: w.rem_sleep_min,
        ademhaling: w.respiration_avg,
        slaapscore: w.sleep_score,
      })),
    };
  }

  const gevoel = gevoelPerRit();
  const vooruit = vormVooruit();

  return {
    vandaag: calc.todayStr(),
    vandaagWeekdag: calc.weekdayNameForDate(calc.todayStr()),
    // Een kant-en-klare kalender, zodat het model weekdag en datum niet zelf
    // hoeft uit te rekenen: daar ging het een dag naast (vrijdag op de 31e).
    komendeDagen: Array.from({ length: 14 }, (_, i) => {
      const d = new Date(calc.todayStr() + "T00:00:00");
      d.setDate(d.getDate() + i);
      const datum = calc.toDateStr(d);
      return `${calc.weekdayNameForDate(datum).toLowerCase()} ${datum}`;
    }),
    doelen: doelenVoorCoach(),
    eerderGesprek: getRecentConversation(),
    hartslagzones: hrZones ? hrZones.map((z) => ({ zone: z.zone, naam: z.naam, van: z.vanBpm, tot: z.totBpm })) : null,
    vermogen: vermogenVoorCoach(),
    lichaamsgewicht: weightSummary,
    herstel,
    krachtcontext,
    pauzes: pauzesVoorCoach(),
    planVersusGedaan: getPlanVersusGedaan(21),
    eerdereOordelen: recenteOordelen(),
    huidigePlanning: getUpcomingPlan(14),
    vormVooruit: vooruit && {
      perDag: vooruit.dagen.slice(1, 15).map((d) => ({ datum: d.date, vorm: d.vorm, gepland: d.punten })),
      evenement: vooruit.evenement,
      planningGevuldTot: vooruit.gevuldTot,
    },
    // De afgesproken lange lijn; null als er nog geen is.
    blokplan: huidigBlokplan(db),
    recenteVerplaatsingen: getRecentMoves(14),
    eerderAfgewezenVoorstellen: getRecentDeclines(14),
    trainingsbelasting: currentLoad
      ? {
          ctlFitness: currentLoad.ctl,
          atlVermoeidheid: currentLoad.atl,
          tsbVorm: currentLoad.tsb,
          vormVandaag: calc.describeForm(vorm),
          puntenPerWeek: weekGrens(trainingLoadSeries),
          tsbEenWeekGeleden: loadWeekAgo ? loadWeekAgo.tsb : null,
          actiefOverdag: dagactiviteit(plusDagen(calc.todayStr(), -6), calc.todayStr()).dagen.filter((d) => d.minuten)
            .map((d) => ({ datum: d.datum, minuten: d.minuten, punten: d.punten, zwaarte: d.keuze ?? (d.controleren ? "nog te bevestigen" : "gewoon") })),
          methode: schema.profile.ftp ? "vermogen (FTP-gebaseerd, nauwkeurig)" : "hartslag (schatting)",
        }
      : null,
    schema: schema.days.map((d) => ({
      dag: d.name,
      vasteWeekdagen: d.weekdays && d.weekdays.length ? d.weekdays : null,
      moment: d.timeOfDay ? timeOfDayLabel(d.timeOfDay) : null,
      // The last logged sets per exercise, so the coach can propose a concrete
      // next step ("squat 3x5 at 102.5, up from 100") instead of vague advice.
      oefeningen: d.exercises.map((e) => {
        const lastLog = workoutLogs.find((l) => l.exercises.some((x) => x.name === e.name && x.sets.length));
        const lastSets = lastLog
          ? lastLog.exercises.find((x) => x.name === e.name).sets.map((s) => `${s.weight}kg x ${s.reps}`)
          : null;
        return {
          naam: e.name,
          doel: `${e.targetSets}x${e.targetReps}`,
          laatstGelogd: lastSets ? { datum: lastLog.date, sets: lastSets } : null,
        };
      }),
    })),
    vasteCardiomomenten: schema.cardioDays.map((c) => ({ dag: c.weekday, type: c.type, moment: c.timeOfDay ? timeOfDayLabel(c.timeOfDay) : null, notities: c.notes })),
    langetermijnSamenvattingKracht: strengthHistorySummary,
    langetermijnSamenvattingCardio: cardioHistorySummary,
    recenteKrachttrainingen: workoutLogs.slice(0, 8).map((l) => ({
      datum: l.date, moment: l.timeOfDay ? timeOfDayLabel(l.timeOfDay) : null, dag: l.dayName, rpe: l.rpe ?? null, duur_min: l.durationMin ?? null, notities: l.notes,
      ...(l.hartslag ? { gem_hartslag: l.hartslag.gemiddeld, max_hartslag: l.hartslag.max } : {}),
      oefeningen: l.exercises.map((e) => ({ naam: e.name, sets: e.sets.map((s) => `${s.weight}kg x ${s.reps}`) })),
    })),
    recenteCardio: cardioLogs.slice(0, 8).map((c) => {
      const tssResult = calc.computeSessionTSS(c, calc.ftpOpDatum(schema.profile, c.date), hrZones, schema.profile.thresholdPaceSecPerKm);
      return {
        datum: c.date, moment: c.timeOfDay ? timeOfDayLabel(c.timeOfDay) : null, type: c.type,
        fiets: calc.subTypeLabel(c.subType), ondergrond: calc.surfaceLabel(c.surface), duur_min: c.duration_min, afstand_km: c.distance_km,
        gem_hartslag: c.avg_hr, max_hartslag: c.max_hr, hartslagzone: calc.zoneForHr(c.avg_hr, hrZones), gem_snelheid_kmu: calc.computeAvgSpeedKmh(c.distance_km, c.duration_min),
        gem_vermogen_watt: c.avg_power, ...(c.power_estimated ? { vermogenGeschatDoorStrava: true } : {}), max_vermogen_watt: c.max_power, gewogen_gem_vermogen_watt: c.weighted_avg_power,
        watt_per_kg: calc.computeWattsPerKg(c.avg_power, calc.getWeightAtDate(weightLogs, c.date)),
        tss: tssResult ? tssResult.tss : null, intensiteitsfactor: tssResult ? tssResult.intensityFactor : null, tssMethode: tssResult ? tssResult.method : null,
        gem_cadans: c.avg_cadence, max_cadans: c.max_cadence, hoogtemeters_omhoog: c.elevation_gain_m, hoogtemeters_omlaag: c.elevation_loss_m, tempo: c.pace, notities: c.notes,
        rpe: c.rpe ?? null, rpeNormaalBijZoNRit: gevoel.get(c.id)?.normaal ?? null,
        // Samengevat, niet uitgeschreven. De volledige tijdreeks van acht
        // ritten was 46.000 tokens — zevenennegentig procent van alles wat de
        // coach kreeg — om twee dingen te laten aflezen die hier beter zijn
        // uit te rekenen: zat er structuur in, en liep de hartslag op bij
        // gelijkblijvend vermogen.
        verloop: calc.summarizeSessionProfile(c.profile, {
          avgPower: c.avg_power,
          normalizedPower: c.weighted_avg_power,
        }),
      };
    }),
    geplandeEvenementen: upcomingEvents.map((e) => ({ naam: e.name, datum: e.date, overDagen: calc.daysUntil(e.date), type: e.type, doel: e.target, notities: e.notes })),
    vraagVanGebruiker: question,
  };
}

function leesAntwoord(rawText) {
  try {
    return JSON.parse(stripJsonFences(rawText));
  } catch {
    return null;
  }
}

/**
 * Leest het voorstel na en laat de coach het zo nodig één keer verbeteren.
 *
 * Eén keer en niet vaker: elke ronde is een betaalde aanroep. Wat er dan nog
 * niet klopt komt als waarschuwing bij het antwoord te staan.
 */
async function metControle(antwoord, payload) {
  const workoutLogs = serializeWorkoutLogs(db.prepare("SELECT * FROM workout_logs ORDER BY date DESC, created_at DESC").all());
  const context = {
    workoutLogs,
    reeks: vormOp()?.reeks,
    gebruikelijk: calc.usualStrengthSession(workoutLogs),
    evenementen: payload.geplandeEvenementen.map((e) => e.datum),
    planning: payload.huidigePlanning,
    datumVan: (dag) => resolveDate(dag),
  };
  const lijst = (v) => (Array.isArray(v) ? v : []);
  const kijkNa = (a) => controleerVoorstel(lijst(a.krachtVoorstel), lijst(a.cardioVoorstel), context);

  let beste = antwoord;
  let punten = kijkNa(antwoord);
  if (punten.length === 0) return antwoord;

  console.log(`[coach] antwoord nagekeken: ${punten.map((p) => p.soort).join(", ")}`);
  try {
    const { rawText } = await callCoachModel({
      systemPrompt: buildCoachSystemPrompt(),
      userContent: JSON.stringify({
        ...payload,
        jeConceptAntwoord: antwoord,
        verbeterEerst: punten.map((p) => p.opdracht),
      }),
      maxTokens: 1000,
      vervolg: true,
    });
    const verbeterd = leesAntwoord(rawText);
    // Alleen beter als de fout weg is én wat er stond er nog staat.
    const compleet = ["krachtVoorstel", "cardioVoorstel"].every((k) => !lijst(antwoord[k]).length || lijst(verbeterd?.[k]).length);
    if (verbeterd?.analyse && compleet && kijkNa(verbeterd).length < punten.length) {
      beste = verbeterd;
      punten = kijkNa(verbeterd);
    }
  } catch (err) {
    console.warn(`[coach] verbeteren mislukt, het eerste antwoord blijft staan: ${err.message}`);
  }

  // Een onterechte 0 wordt hieronder zelf hersteld, dus die hoeft er niet bij.
  const over = punten.filter((p) => p.soort !== "nul").map((p) => `${p.melding} Kijk of dat de bedoeling is.`);
  return {
    ...beste,
    krachtVoorstel: zonderOnterechteNul(lijst(beste.krachtVoorstel), punten),
    waarschuwing: [beste.waarschuwing, ...over].filter(Boolean).join(" ") || null,
  };
}

/**
 * Runs a full coach consultation and stores the answer. Extracted from the
 * route so the scheduler can call it directly for automatic runs — going back
 * out through HTTP just to reach our own endpoint would be silly.
 *
 * triggerType records why the answer exists ('handmatig', 'wekelijks',
 * 'signaal') so the athlete can see whether they asked for it or the app did.
 */
async function runCoachConsultation({ question = null, triggerType = "handmatig", triggerReason = null }) {
  const payload = buildCoachPayload({ question });


  try {
    const { rawText, provider, model } = await callCoachModel({
      systemPrompt: buildCoachSystemPrompt(),
      userContent: JSON.stringify(payload),
      maxTokens: 1000,
    });

    let structured = leesAntwoord(rawText);
    if (structured) {
      console.log(`[coach] antwoord via ${provider} (${model})`);
      structured = await metControle(structured, payload);
    }

    const entryId = `coach-${Date.now()}`;
    const entry = structured
      ? {
          id: entryId,
          model,
          date: new Date().toISOString(),
          question,
          analyse: structured.analyse || null,
          tips: Array.isArray(structured.tips) ? structured.tips : [],
          waarschuwing: structured.waarschuwing || null,
          cardioVoorstel: Array.isArray(structured.cardioVoorstel) ? structured.cardioVoorstel : [],
          krachtVoorstel: Array.isArray(structured.krachtVoorstel) ? structured.krachtVoorstel : [],
          blokplan: normalizeBlokplan(structured.blokplan),
        }
      : { id: entryId, model, date: new Date().toISOString(), question, rawFeedback: rawText };

    db.prepare(
      "INSERT INTO coach_history (id, date, question, analyse, tips_json, waarschuwing, cardio_voorstel_json, raw_feedback, kracht_voorstel_json, trigger_type, trigger_reason, blokplan_json, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      entry.id,
      entry.date,
      question,
      entry.analyse || null,
      entry.tips ? JSON.stringify(entry.tips) : null,
      entry.waarschuwing || null,
      entry.cardioVoorstel ? JSON.stringify(entry.cardioVoorstel) : null,
      entry.rawFeedback || null,
      entry.krachtVoorstel ? JSON.stringify(entry.krachtVoorstel) : null,
      triggerType,
      triggerReason,
      entry.blokplan ? JSON.stringify(entry.blokplan) : null,
      model
    );

    return entry;
  } catch (err) {
    throw err; // surfaced by the caller: the route turns it into a 502, the scheduler logs it
  }
}

// GET /api/coach/provider - which model is configured (diagnostics)
router.get("/provider", (req, res) => {
  res.json(describeProvider());
});

// GET /api/coach/modellen - waar je uit kunt kiezen, en wat er nu staat
router.get("/modellen", async (req, res) => {
  res.json({ ...(await beschikbareModellen()), inGebruik: describeProvider() });
});

// PUT /api/coach/model  { model: string | null }  - null is terug naar de standaard
router.put("/model", async (req, res) => {
  const model = req.body?.model || null;
  if (model) {
    const { modellen, fouten } = await beschikbareModellen();
    if (!modellen.some((m) => m.id === model)) {
      return res.status(400).json({
        error: fouten.length ? `Kon het model niet controleren (${fouten.join("; ")}).` : "Dit model mag je sleutel niet gebruiken.",
      });
    }
  }
  db.prepare("UPDATE coach_automation SET model = ? WHERE id = 1").run(model);
  res.json(describeProvider());
});

// POST /api/coach/ask  { question?: string }
router.post("/ask", async (req, res) => {
  try {
    const entry = await runCoachConsultation({ question: req.body.question || null });
    res.json(entry);
  } catch (err) {
    // A budget refusal is not a provider failure: 502 would suggest the model
    // is unreachable, when in fact the app declined to call it.
    res.status(err.status === 429 ? 429 : 502).json({ error: err.message });
  }
});

// GET /api/coach/blokplan - het geldende blokplan vanaf deze week, of null
router.get("/blokplan", (req, res) => {
  res.json(huidigBlokplan(db));
});

// GET /api/coach/history
router.get("/history", (req, res) => {
  const rows = db.prepare("SELECT * FROM coach_history ORDER BY date DESC").all();
  res.json(
    rows.map((r) => ({
      id: r.id,
      date: r.date,
      question: r.question,
      model: r.model ?? null,
      analyse: r.analyse,
      tips: r.tips_json ? JSON.parse(r.tips_json) : [],
      waarschuwing: r.waarschuwing,
      triggerType: r.trigger_type || "handmatig",
      triggerReason: r.trigger_reason,
      cardioVoorstel: r.cardio_voorstel_json ? JSON.parse(r.cardio_voorstel_json) : [],
      krachtVoorstel: r.kracht_voorstel_json ? JSON.parse(r.kracht_voorstel_json) : [],
      blokplan: r.blokplan_json ? JSON.parse(r.blokplan_json) : null,
      rawFeedback: r.raw_feedback,
    }))
  );
});

// DELETE /api/coach/history/:id
router.delete("/history/:id", (req, res) => {
  db.prepare("DELETE FROM coach_history WHERE id = ?").run(req.params.id);
  res.status(204).end();
});

module.exports = router;
module.exports.doelenVoorCoach = doelenVoorCoach;
module.exports.runCoachConsultation = runCoachConsultation;
module.exports.buildCoachPayload = buildCoachPayload;
module.exports.getRecentConversation = getRecentConversation;
