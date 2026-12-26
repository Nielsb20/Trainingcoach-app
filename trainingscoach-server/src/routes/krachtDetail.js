"use strict";

/**
 * De analyse van één krachttraining: sets naast het plan en de vorige keer, de
 * hartslag met de momenten waarop je een set afvinkte, en het oordeel van de coach.
 */
const express = require("express");
const { db } = require("../db/db");
const calc = require("../lib/calculations");
const { serializeWorkoutLogs } = require("./workoutLogs");
const { bewaardOordeel, vraagOordeel } = require("../lib/sessieOordeel");
const { vormOp } = require("../lib/vorm");
const { VORM_UITLEG } = require("../lib/coachPrompt");

const router = express.Router();

const sleutel = (naam) => String(naam || "").trim().toLowerCase();
const volume = (sets) => Math.round(sets.reduce((s, x) => s + x.weight * x.reps, 0));
const afgerond = (x) => Math.round(x * 10) / 10;

/** Hoe lang er tussen twee afgevinkte sets zat, in seconden. Langer dan een kwartier was iets anders. */
function tussenSets(sets) {
  const tijden = sets.map((s) => s.doneAt).filter(Boolean).sort((a, b) => a - b);
  const gaten = tijden.slice(1).map((t, i) => (t - tijden[i]) / 1000).filter((g) => g > 0 && g <= 900);
  return gaten.length ? Math.round(gaten.reduce((a, b) => a + b, 0) / gaten.length) : null;
}

/** De hartslag op een moment in de opname, uit het dichtstbijzijnde punt. */
function hartslagOp(hartslag, minuut) {
  const punt = hartslag.verloop.reduce(
    (best, p) => (!best || Math.abs(p.tMin - minuut) < Math.abs(best.tMin - minuut) ? p : best), null
  );
  return punt && Math.abs(punt.tMin - minuut) <= 2 ? punt.gemHartslag : null;
}

function analyse(id) {
  const rij = db.prepare("SELECT * FROM workout_logs WHERE id = ?").get(id);
  if (!rij) return null;
  // Alles tot en met deze training, nieuwste eerst: de rest is vergelijking.
  const alle = serializeWorkoutLogs(
    db.prepare("SELECT * FROM workout_logs WHERE date <= ? ORDER BY date DESC, created_at DESC").all(rij.date)
  );
  const plek = alle.findIndex((l) => l.id === id);
  const log = alle[plek];
  const eerder = alle.slice(plek + 1);
  const { hartslag } = log;

  const plan = db.prepare("SELECT * FROM planned_sessions WHERE completed_cardio_log_id = ?").get(id);
  const doelen = new Map(
    (plan?.strength_targets_json ? JSON.parse(plan.strength_targets_json) : []).map((d) => [sleutel(d.naam), d])
  );

  const oefeningen = log.exercises.map((ex) => {
    const naam = sleutel(ex.name);
    const vorigeLog = eerder.find((l) => l.exercises.some((e) => sleutel(e.name) === naam && e.sets.length));
    const vorigeSets = vorigeLog?.exercises.find((e) => sleutel(e.name) === naam && e.sets.length).sets;
    return {
      naam: ex.name,
      sets: ex.sets.map((s) => {
        const minuut = s.doneAt && hartslag?.startedAt ? (s.doneAt - hartslag.startedAt) / 60000 : null;
        const binnen = minuut !== null && minuut >= 0 && minuut <= hartslag.duurMin + 1;
        return {
          weight: s.weight, reps: s.reps,
          tMin: binnen ? afgerond(minuut) : null,
          hartslag: binnen ? hartslagOp(hartslag, minuut) : null,
        };
      }),
      volumeKg: volume(ex.sets),
      gepland: doelen.get(naam) || null,
      vorige: vorigeLog
        ? { datum: vorigeLog.date, sets: vorigeSets.map(({ weight, reps }) => ({ weight, reps })), volumeKg: volume(vorigeSets) }
        : null,
    };
  });

  const alleSets = log.exercises.flatMap((e) => e.sets);
  return {
    sessie: {
      id: log.id, date: log.date, timeOfDay: log.timeOfDay, dayName: log.dayName,
      notes: log.notes, rpe: log.rpe, durationMin: log.durationMin,
    },
    berekend: {
      aantalSets: alleSets.length,
      volumeKg: volume(alleSets),
      sRpe: calc.computeSessionRpe(log),
      tussenSetsSec: tussenSets(alleSets),
    },
    oefeningen,
    plan: plan ? { omschrijving: plan.description } : null,
    hartslag: hartslag
      ? { gemiddeld: hartslag.gemiddeld, max: hartslag.max, duurMin: hartslag.duurMin, verloop: hartslag.verloop }
      : null,
    eerder: eerder
      .filter((l) => sleutel(l.dayName) === sleutel(log.dayName))
      .slice(0, 5)
      .map((l) => ({
        id: l.id, datum: l.date, durationMin: l.durationMin, rpe: l.rpe,
        volumeKg: volume(l.exercises.flatMap((e) => e.sets)), gemHartslag: l.hartslag?.gemiddeld ?? null,
      })),
    feedback: bewaardOordeel(id),
  };
}

// GET /api/kracht-sessies/:id
router.get("/:id", (req, res) => {
  const uit = analyse(req.params.id);
  if (!uit) return res.status(404).json({ error: "Training niet gevonden." });
  res.json(uit);
});

const OPDRACHT =
  "Je bent een ervaren krachtcoach voor een duursporter. Je beoordeelt ÉÉN specifieke krachttraining van je cliënt. " +
  "Alle cijfers zijn vooraf berekend en hard: reken ze niet opnieuw uit en wijk er niet vanaf. " +
  "Vergelijk per oefening de gedane sets met gepland (wat de coach voorstelde) en met vorige (de laatste keer dat deze oefening gedaan is). Is gepland null, dan stond er niets gepland; verwijt dat niet. " +
  "Minder doen dan gepland kan een verstandige keuze zijn: kijk naar rpe, notities en de omschrijving van het plan voordat je er iets van vindt. " +
  "Een gewicht van 0 betekent lichaamsgewicht. volume_kg telt lichaamsgewicht niet mee en zegt dus niets over zulke oefeningen; vergelijk het alleen tussen trainingen met dezelfde oefeningen. " +
  "De hartslag zegt iets over de conditionele belasting en de rust tussen sets, niet over hoe zwaar er getild is. Daarvoor kijk je naar rpe en gewichten. hartslag_bij_afvinken is de hartslag vlak na een set. seconden_tussen_sets is inclusief de set zelf. " +
  "Een veld dat null is, is niet gemeten of niet ingevuld: verzin er niets bij. " +
  "vormVooraf is de vorm waarmee de cliënt aan deze training begon, zonder deze training zelf. " + VORM_UITLEG +
  "Gebruik het om te verklaren waarom iets zwaarder of lichter ging dan verwacht, bijvoorbeeld na een korte nacht, maar alleen als de cijfers dat dragen. Is het null, noem het dan niet. " +
  "blessuresEnBeperkingen in doelen is een harde grens voor je tips. " +
  "Antwoord UITSLUITEND met geldig JSON, zonder markdown: " +
  '{"analyse": string, "tips": string[]}. ' +
  "analyse: 3 tot 5 zinnen over deze training, concreet en met de cijfers erbij. " +
  "tips: 1 tot 3 punten voor de volgende keer, waar mogelijk met een gewicht of aantal herhalingen. " +
  "Wees eerlijk en specifiek, geen loze complimenten, geen opmaak binnen de tekstvelden.";

// POST /api/kracht-sessies/:id/feedback  { force?: boolean }
router.post("/:id/feedback", async (req, res) => {
  const a = analyse(req.params.id);
  if (!a) return res.status(404).json({ error: "Training niet gevonden." });
  if (a.feedback && !req.body?.force) return res.json({ ...a.feedback, uitCache: true });

  const { doelenVoorCoach } = require("./coach");
  const kort = (sets) => sets.map((s) => `${s.weight} kg x ${s.reps}`);
  const payload = {
    vandaag: calc.todayStr(),
    doelen: doelenVoorCoach(),
    vormVooraf: calc.describeForm(vormOp(a.sessie.date, { voorTraining: true })),
    training: {
      datum: a.sessie.date, moment: a.sessie.timeOfDay, dag: a.sessie.dayName,
      duur_min: a.sessie.durationMin, rpe: a.sessie.rpe, notities: a.sessie.notes,
      aantal_sets: a.berekend.aantalSets, volume_kg: a.berekend.volumeKg,
      seconden_tussen_sets: a.berekend.tussenSetsSec,
      gem_hartslag: a.hartslag?.gemiddeld ?? null, max_hartslag: a.hartslag?.max ?? null,
      plan: a.plan?.omschrijving ?? null,
      oefeningen: a.oefeningen.map((o) => ({
        naam: o.naam, gedaan: kort(o.sets),
        hartslag_bij_afvinken: o.sets.some((s) => s.hartslag) ? o.sets.map((s) => s.hartslag) : null,
        gepland: o.gepland,
        vorige: o.vorige ? { datum: o.vorige.datum, sets: kort(o.vorige.sets) } : null,
      })),
    },
    eerdereTrainingenVanDezeDag: a.eerder.map((e) => ({
      datum: e.datum, duur_min: e.durationMin, rpe: e.rpe, volume_kg: e.volumeKg, gem_hartslag: e.gemHartslag,
    })),
  };
  try {
    res.json(await vraagOordeel({ id: a.sessie.id, date: a.sessie.date, systemPrompt: OPDRACHT, payload }));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
