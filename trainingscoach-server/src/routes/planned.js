"use strict";

/**
 * Planned sessions: the coach's cardio proposals, tracked so you can see
 * whether you actually did them.
 *
 * Matching a plan to a real session is done by date + type rather than asking
 * the athlete to tick boxes: the data is already there, so making someone
 * confirm it twice is busywork. Manual override stays possible.
 */

const express = require("express");
const { db } = require("../db/db");
const calc = require("../lib/calculations");
const { normalizeStructure, renderWorkoutFile, describeStructure } = require("../lib/workoutFile");
const { normalizeStrengthTargets } = require("../lib/strengthTargets");
const { inPauze, allePauzes } = require("../lib/pauze");

const router = express.Router();

/** Een fiets uit modeluitvoer: alleen als hij bestaat en de sport fietsen is. */
function veiligeOndersoort(waarde, type) {
  if (!waarde) return null;
  if (calc.baseSportOf(type) === "Hardlopen") return null;
  return calc.BIKE_TYPES.find((s) => s.id === waarde)?.id || null;
}

/** Idem voor de ondergrond, die bij beide sporten kan horen. */
function veiligeOndergrond(waarde, type) {
  if (!waarde) return null;
  const hit = calc.SURFACES.find((s) => s.id === waarde);
  if (!hit) return null;
  const sport = calc.baseSportOf(type);
  if (sport && !hit.sporten.includes(sport)) return null;
  return hit.id;
}

function serialize(row) {
  return {
    id: row.id,
    date: row.date,
    weekday: row.weekday,
    type: row.type,
    description: row.description,
    sourceCoachEntryId: row.source_coach_entry_id,
    completedCardioLogId: row.completed_cardio_log_id,
    status: row.status,
    durationMin: row.duration_min,
    intensity: row.intensity,
    subType: row.sub_type,
    surface: row.surface,
    // De blokkenstructuur, als die er is. Alleen dan kan er een
    // trainingsbestand voor de indoortrainer van gemaakt worden.
    structuur: row.structure_json ? JSON.parse(row.structure_json) : null,
    structuurBron: row.structure_source || null,
    // Per oefening wat de coach voorstelt, voor een krachtsessie. Het
    // krachtloggen zet hiermee de gewichten klaar.
    krachtDoelen: row.strength_targets_json ? JSON.parse(row.strength_targets_json) : null,
    discipline: row.discipline || 'cardio',
    movedFrom: row.moved_from,
    timeOfDay: row.time_of_day,
    locked: !!row.locked,
    replacesId: row.replaces_id,
    // Left behind by advice that has since been replaced. Only meaningful
    // while the session is still open — once it's done or skipped it is
    // history, and history is never stale.
    verouderd: !!row.superseded_by && row.status === "gepland",
    // Valt in een pauze: telt niet als gepland en niet als overgeslagen.
    inPauze: row.status !== "gedaan" && inPauze(row.date),
  };
}

const DUTCH_MONTHS = {
  jan: 0, feb: 1, mrt: 2, maa: 2, apr: 3, mei: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, okt: 9, nov: 10, dec: 11,
};

/**
 * Resolves the coach's day reference to a concrete date.
 *
 * Order matters here. An earlier version only looked at the weekday name and
 * took the next occurrence, which quietly collapsed "zaterdag 1 augustus" and
 * "zaterdag 8 augustus" onto the same day — turning a two-week plan into a
 * week of duplicates. So an explicit day-of-month always wins over the weekday
 * name; the weekday is only used when there's nothing more specific.
 *
 * Returns { date, warning } — warning is set when the coach's weekday and date
 * disagree, so the caller can surface that rather than silently picking one.
 */
function resolveDate(dayText, fromDate = calc.todayStr()) {
  if (!dayText) return null;
  const text = String(dayText).toLowerCase().trim();
  const today = new Date(fromDate + "T00:00:00");

  // 1. ISO date - unambiguous
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];

  // 2. Dutch "1 augustus" / "1 aug 2026" - the day number is the specific bit
  const dutch = text.match(/(\d{1,2})\s+([a-zé]+)\.?(?:\s+(\d{4}))?/i);
  if (dutch) {
    const month = DUTCH_MONTHS[dutch[2].slice(0, 3)];
    if (month !== undefined) {
      const day = Number(dutch[1]);
      let year = dutch[3] ? Number(dutch[3]) : today.getFullYear();
      let candidate = new Date(year, month, day);
      // No year given and the date already passed? The coach means next year
      // (planning "5 januari" in December).
      if (!dutch[3] && candidate < today) {
        candidate = new Date(year + 1, month, day);
      }
      return toIso(candidate);
    }
  }

  // 3. Weekday name only - next occurrence, today included
  const weekdayIndex = calc.WEEKDAYS.findIndex((w) => text.includes(w.toLowerCase()));
  if (weekdayIndex === -1) return null;
  const startIndex = (today.getDay() + 6) % 7; // 0 = Monday
  let delta = weekdayIndex - startIndex;
  if (delta < 0) delta += 7;
  const target = new Date(today);
  target.setDate(target.getDate() + delta);
  return toIso(target);
}

/** Local-date ISO string; toISOString() would shift across the UTC boundary. */
function toIso(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * True when the coach paired a weekday with a date that isn't that weekday.
 * We follow the date, but it's worth telling the user the advice was
 * internally inconsistent.
 */
function weekdayMismatch(dayText, resolvedDate) {
  if (!dayText || !resolvedDate) return null;
  const text = String(dayText).toLowerCase();
  const stated = calc.WEEKDAYS.find((w) => text.includes(w.toLowerCase()));
  if (!stated) return null;
  const actual = calc.weekdayNameForDate(resolvedDate);
  return stated === actual ? null : { genoemd: stated, werkelijk: actual };
}

/**
 * De weekdagen waar een krachtdag aan vastzit. Ingevuld bij Schema gaat voor;
 * staat daar niets maar heet de dag zelf naar een weekdag ("Vrijdag"), dan is
 * dat net zo goed een afspraak. Zonder deze tweede regel kon de coach een dag
 * die letterlijk Vrijdag heet op zaterdag zetten, en dat is precies wat er
 * gebeurde.
 */
function vasteWeekdagenVan(dag) {
  if (!dag) return [];
  const ingevuld = String(dag.weekdays || "").split(",").map((w) => w.trim()).filter(Boolean);
  if (ingevuld.length) return ingevuld;
  const naam = String(dag.name || "").trim().toLowerCase();
  const uitNaam = calc.WEEKDAYS.find((w) => w.toLowerCase() === naam);
  return uitNaam ? [uitNaam] : [];
}

/**
 * Zet een datum op de dichtstbijzijnde vaste weekdag, binnen drie dagen naar
 * voren of naar achteren en nooit in het verleden. Bij gelijke afstand wint de
 * latere dag: een dag uitstellen is veiliger dan een dag minder herstel.
 * Geeft de datum ongewijzigd terug als die al op een vaste dag valt.
 */
function opVasteWeekdag(date, weekdagen, vandaag = calc.todayStr()) {
  if (!weekdagen.length || weekdagen.includes(calc.weekdayNameForDate(date))) return date;
  const basis = new Date(date + "T00:00:00");
  const kandidaten = [];
  for (let delta = -3; delta <= 3; delta++) {
    const d = new Date(basis);
    d.setDate(d.getDate() + delta);
    const iso = toIso(d);
    if (iso >= vandaag && weekdagen.includes(calc.weekdayNameForDate(iso))) kandidaten.push({ iso, delta });
  }
  if (!kandidaten.length) {
    // Alles binnen bereik ligt al achter ons: de eerstvolgende vaste dag dan.
    for (let delta = 1; delta <= 7; delta++) {
      const d = new Date(basis);
      d.setDate(d.getDate() + delta);
      const iso = toIso(d);
      if (iso >= vandaag && weekdagen.includes(calc.weekdayNameForDate(iso))) return iso;
    }
    return date;
  }
  kandidaten.sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta) || b.delta - a.delta);
  return kandidaten[0].iso;
}

/**
 * Looks for a logged cardio session that plausibly fulfils a plan: same day,
 * same sport. Returns the session id, or null.
 */
/**
 * Extracts the sport from a plan's type. The coach writes things like
 * "Fietsen (Herstel)" or "Fietsen - intervallen", while Strava logs a plain
 * "Fietsen" — matching on the full string meant real sessions were marked as
 * missed because the wording differed.
 */
function baseSport(type) {
  if (!type) return "";
  return String(type)
    .split(/[(\-–—]/)[0]
    .trim()
    .toLowerCase();
}

/**
 * Finds the logged session that fulfils a plan.
 *
 * `claimed` holds log ids already matched to another plan in this sweep: one
 * ride can only tick off one planned session. Without that, planning a ride
 * and a run on the same day and then only riding would mark both as done.
 */
function findCompletion(plan, claimed = new Set()) {
  if ((plan.discipline || "cardio") === "kracht") {
    // Any gym session that day fulfils the plan; insisting the schema day
    // matches exactly would mark a swapped A/B day as missed.
    const row = db
      .prepare("SELECT id FROM workout_logs WHERE date = ?")
      .all(plan.date)
      .find((r) => !claimed.has(r.id));
    return row?.id ?? null;
  }

  const sameDay = db
    .prepare("SELECT id, type FROM cardio_logs WHERE date = ?")
    .all(plan.date)
    .filter((log) => !claimed.has(log.id));
  if (sameDay.length === 0) return null;

  // Same sport first, tolerating the coach's wording: "Fietsen (Herstel)"
  // should match a plain "Fietsen" from Strava.
  const wanted = baseSport(plan.type);
  const match = sameDay.find((log) => baseSport(log.type) === wanted);
  if (match) return match.id;

  // Nothing of the planned sport, but something else was logged and no other
  // plan has claimed it: treat that as a swapped session rather than a miss.
  // Een wandeling telt pas als vervanging als de dag voorbij is. Anders vinkte
  // een ommetje 's ochtends de rit van 's avonds af, met startknop en al.
  const vervanging = sameDay.filter((log) => plan.date < calc.todayStr() || baseSport(log.type) !== "wandelen");
  return (vervanging.find((log) => baseSport(log.type) !== "wandelen") || vervanging[0])?.id ?? null;
}

/**
 * Refreshes completion status for all plans that aren't resolved yet.
 *
 * Kijkt ook naar sessies die de automaat zelf op overgeslagen heeft gezet.
 * Synchroniseer je maandag pas woensdag met Strava, dan is die rit inmiddels
 * als gemist weggezet en kon geen enkele import dat nog rechtzetten — terwijl
 * het bewijs er alsnog is. Een overslaan dat de sporter zélf heeft gekozen
 * blijft onaangeroerd; dat is een beslissing, geen gebrek aan gegevens.
 */
function refreshCompletions() {
  const today = calc.todayStr();
  const open = db.prepare("SELECT * FROM planned_sessions WHERE status = 'gepland'").all();
  const autoSkipped = db
    .prepare("SELECT * FROM planned_sessions WHERE status = 'overgeslagen' AND auto_skipped = 1")
    .all();
  const update = db.prepare(
    "UPDATE planned_sessions SET completed_cardio_log_id = ?, status = ?, auto_skipped = ? WHERE id = ?"
  );
  // Sessions already tied to a plan, so one workout can't satisfy two.
  const claimed = new Set(
    db.prepare("SELECT completed_cardio_log_id AS id FROM planned_sessions WHERE completed_cardio_log_id IS NOT NULL")
      .all()
      .map((r) => r.id)
  );

  // Same-sport matches take priority: check plans whose sport was actually
  // logged before letting a leftover session count as a swap. De vraag "is deze
  // sport die dag gelogd?" wordt één keer per sessie beantwoord en niet in de
  // comparator zelf — daar werd hij bij elke vergelijking opnieuw gesteld.
  const loggedStmt = db.prepare("SELECT 1 FROM cardio_logs WHERE date = ? AND LOWER(type) LIKE ?");
  const ordered = open
    .map((plan) => ({ plan, sportGelogd: loggedStmt.get(plan.date, baseSport(plan.type) + "%") ? 0 : 1 }))
    .sort((a, b) => a.sportGelogd - b.sportGelogd)
    .map((entry) => entry.plan);

  ordered.forEach((plan) => {
    const completedId = findCompletion(plan, claimed);
    if (completedId) {
      claimed.add(completedId);
      update.run(completedId, "gedaan", 0, plan.id);
    } else if (plan.date < today) {
      // Only mark as missed once the day has actually passed. Vastgelegd dat
      // de automaat dit deed, zodat een latere import het mag rechtzetten.
      update.run(null, "overgeslagen", 1, plan.id);
    }
  });

  // Pas hierna, zodat een nog openstaande sessie altijd voorrang heeft op een
  // training die al als gemist was weggezet.
  autoSkipped.forEach((plan) => {
    const completedId = findCompletion(plan, claimed);
    if (completedId) {
      claimed.add(completedId);
      update.run(completedId, "gedaan", 0, plan.id);
    }
  });
}

/**
 * GET /api/planned?from=YYYY-MM-DD&to=YYYY-MM-DD
 * (or ?weeks=4 for a trailing window, kept for convenience)
 *
 * An explicit range lets the planner page forwards — the coach happily plans
 * three weeks out, and a fixed two-week window would hide that.
 */
router.get("/", (req, res) => {
  refreshCompletions();

  let fromStr, toStr;
  if (req.query.from) {
    fromStr = req.query.from;
    toStr = req.query.to || null;
  } else {
    const weeks = Math.min(Number(req.query.weeks) || 4, 26);
    const from = new Date();
    from.setDate(from.getDate() - weeks * 7);
    fromStr = calc.toDateStr(from);
    toStr = null;
  }

  const rows = toStr
    ? db.prepare("SELECT * FROM planned_sessions WHERE date >= ? AND date <= ? ORDER BY date").all(fromStr, toStr)
    : db.prepare("SELECT * FROM planned_sessions WHERE date >= ? ORDER BY date").all(fromStr);

  // Attach the session that fulfilled each completed plan. A tick alone tells
  // you it happened; the numbers tell you how it went — the same reason events
  // show their result rather than just a flag.
  const cardioStmt = db.prepare(
    `SELECT id, type, duration_min, distance_km, avg_hr, max_hr, avg_power,
            weighted_avg_power, elevation_gain_m
     FROM cardio_logs WHERE id = ?`
  );
  const strengthStmt = db.prepare(
    "SELECT id, day_name, rpe, duration_min FROM workout_logs WHERE id = ?"
  );

  const { hartslagPerTraining } = require("../lib/krachtHartslag");
  const hartslag = hartslagPerTraining();
  const plans = rows.map((row) => {
    const plan = serialize(row);
    if (!row.completed_cardio_log_id) return plan;

    if ((row.discipline || "cardio") === "kracht") {
      const log = strengthStmt.get(row.completed_cardio_log_id);
      if (!log) return plan;
      const exercises = db
        .prepare("SELECT name FROM workout_log_exercises WHERE workout_log_id = ? ORDER BY sort_order")
        .all(log.id)
        .map((e) => e.name);
      return {
        ...plan,
        sessie: {
          id: log.id,
          discipline: "kracht",
          dayName: log.day_name,
          rpe: log.rpe,
          durationMin: log.duration_min,
          avgHr: hartslag.get(log.id)?.gemiddeld ?? null,
          oefeningen: exercises,
        },
      };
    }

    const log = cardioStmt.get(row.completed_cardio_log_id);
    if (!log) return plan;
    return {
      ...plan,
      sessie: {
        id: log.id,
        discipline: "cardio",
        type: log.type,
        durationMin: log.duration_min,
        distanceKm: log.distance_km,
        avgHr: log.avg_hr,
        maxHr: log.max_hr,
        avgPower: log.avg_power,
        normalizedPower: log.weighted_avg_power,
        elevationGainM: log.elevation_gain_m,
      },
    };
  });
  const done = plans.filter((p) => p.status === "gedaan").length;
  const missed = plans.filter((p) => p.status === "overgeslagen" && !p.inPauze).length;
  const upcoming = plans.filter((p) => p.status === "gepland" && !p.inPauze).length;

  // Strength sessions aren't planned here (they follow a fixed schema), but
  // they belong in the week view: a plan that hides half your training week
  // isn't much of a plan.
  const strength = (toStr
    ? db.prepare("SELECT id, date, day_name, rpe, duration_min FROM workout_logs WHERE date >= ? AND date <= ? ORDER BY date").all(fromStr, toStr)
    : db.prepare("SELECT id, date, day_name, rpe, duration_min FROM workout_logs WHERE date >= ? ORDER BY date").all(fromStr))
    .map((w) => ({
      id: w.id,
      date: w.date,
      dayName: w.day_name,
      rpe: w.rpe,
      durationMin: w.duration_min,
      avgHr: hartslag.get(w.id)?.gemiddeld ?? null,
    }))
    // Skip any already shown as the completion of a planned session, or the
    // same workout would appear twice on the same day.
    .filter((w) => !plans.some((p) => p.completedCardioLogId === w.id));

  // Events belong in the week view: a plan that hides the race you're building
  // towards is missing the thing that gives it shape.
  const events = (toStr
    ? db.prepare("SELECT * FROM events WHERE date >= ? AND date <= ? ORDER BY date").all(fromStr, toStr)
    : db.prepare("SELECT * FROM events WHERE date >= ? ORDER BY date").all(fromStr))
    .map((e) => ({
      id: e.id,
      date: e.date,
      name: e.name,
      type: e.type,
      target: e.target,
      notes: e.notes,
      daysUntil: calc.daysUntil(e.date),
    }));

  // Link each event to the session that was actually ridden that day. An event
  // you've completed shouldn't sit in the planner as an unconnected flag —
  // and the ride's numbers are the most interesting thing about it afterwards.
  const eventsWithLogs = events.map((e) => {
    const log = db
      .prepare(
        `SELECT id, type, duration_min, distance_km, avg_hr, max_hr, avg_power,
                weighted_avg_power, elevation_gain_m
         FROM cardio_logs WHERE date = ?
         ORDER BY COALESCE(distance_km, 0) DESC LIMIT 1`
      )
      .get(e.date);
    return {
      ...e,
      voltooid: !!log,
      sessie: log
        ? {
            id: log.id,
            type: log.type,
            durationMin: log.duration_min,
            distanceKm: log.distance_km,
            avgHr: log.avg_hr,
            maxHr: log.max_hr,
            avgPower: log.avg_power,
            normalizedPower: log.weighted_avg_power,
            elevationGainM: log.elevation_gain_m,
          }
        : null,
    };
  });

  // Cardio you did without planning it: a walk on a strength day belongs in the
  // week view for the same reason. Links are checked across all plans, because
  // a session may fulfil one just outside this range.
  const gekoppeld = new Set([
    ...db.prepare("SELECT completed_cardio_log_id AS id FROM planned_sessions WHERE completed_cardio_log_id IS NOT NULL").all().map((r) => r.id),
    ...eventsWithLogs.map((e) => e.sessie?.id),
  ]);
  const extraCardio = db
    .prepare(
      `SELECT id, date, type, duration_min, distance_km, avg_hr FROM cardio_logs
       WHERE date >= ? AND date <= ? ORDER BY date`
    )
    .all(fromStr, toStr || "9999-12-31")
    .filter((c) => !gekoppeld.has(c.id))
    .map((c) => ({
      id: c.id,
      date: c.date,
      type: c.type,
      durationMin: c.duration_min,
      distanceKm: c.distance_km,
      avgHr: c.avg_hr,
    }));

  // The next event regardless of the visible range: three weeks out it won't
  // appear in the fortnight on screen, which is precisely when it's easy to
  // forget it's coming.
  const nextEventRow = db
    .prepare("SELECT * FROM events WHERE date >= ? ORDER BY date LIMIT 1")
    .get(calc.todayStr());
  const volgendEvenement = nextEventRow
    ? {
        id: nextEventRow.id,
        name: nextEventRow.name,
        date: nextEventRow.date,
        type: nextEventRow.type,
        target: nextEventRow.target,
        daysUntil: calc.daysUntil(nextEventRow.date),
      }
    : null;

  res.json({
    plans,
    pauzes: allePauzes(),
    krachttrainingen: strength,
    extraCardio,
    evenementen: eventsWithLogs,
    volgendEvenement,
    samenvatting: {
      totaal: plans.length,
      gedaan: done,
      overgeslagen: missed,
      gepland: upcoming,
      opvolgingPercentage: done + missed > 0 ? Math.round((done / (done + missed)) * 100) : null,
    },
  });
});

/**
 * POST /api/planned/from-coach  { coachEntryId }
 *
 * Turns a coach answer into proposals, classified by what they'd do to the
 * existing plan. The goal is a plan that stays stable unless there's a reason
 * to change it — an athlete shouldn't have their week rewritten every time
 * they ask a question.
 *
 *   nieuw     - the day was empty; pure addition
 *   wijziging - the day already had a session; shown side by side so you can
 *               compare rather than silently losing what you had
 *   (locked sessions are skipped entirely and never proposed over)
 */
/**
 * Turns a coach answer into proposals. Extracted from the route so automatic
 * runs can use exactly the same path as a manual "Zet in planning" click —
 * same conflict handling, same respect for locked sessions, no second code
 * path that could drift out of step.
 */
// In één transactie: gaat het halverwege mis, dan staan de vorige voorstellen er nog.
const createProposalsFromCoachEntry = db.transaction((coachEntryId) => {
  const entry = db.prepare("SELECT * FROM coach_history WHERE id = ?").get(coachEntryId);
  if (!entry) throw new Error("Coachantwoord niet gevonden.");
  if (!entry.cardio_voorstel_json) return { created: [], skipped: [], waarschuwingen: [], nieuw: 0, wijzigingen: 0, cardio: 0, kracht: 0 };

  const cardioProposals = JSON.parse(entry.cardio_voorstel_json);
  const strengthProposals = entry.kracht_voorstel_json ? JSON.parse(entry.kracht_voorstel_json) : [];
  // One list, tagged by discipline, so the same conflict/lock rules apply to both.
  const proposals = [
    ...cardioProposals.map((p) => ({ ...p, discipline: "cardio", label: p.type })),
    ...strengthProposals.map((p) => ({ ...p, discipline: "kracht", label: p.schemaDag })),
  ];

  // Een antwoord zonder voorstellen vervangt niets. Een automatische ronde die
  // "laat maar staan" zegt, gooide anders weg wat je nog moest bekijken.
  if (proposals.length === 0) return { created: [], skipped: [], waarschuwingen: [], nieuw: 0, wijzigingen: 0, cardio: 0, kracht: 0 };

  // Older proposals you never acted on are superseded by this newer advice.
  // Accepted plans, history and explicit declines are left alone.
  db.prepare("DELETE FROM planned_sessions WHERE status = 'voorgesteld'").run();

  const insert = db.prepare(
    `INSERT INTO planned_sessions
       (id, date, weekday, type, description, source_coach_entry_id, status, replaces_id, discipline,
        sub_type, surface, structure_json, structure_source, strength_targets_json)
     VALUES (?, ?, ?, ?, ?, ?, 'voorgesteld', ?, ?, ?, ?, ?, ?, ?)`
  );
  // De oefeningen per schemadag, om de getallen van de coach tegen te houden.
  const schemaOefeningen = new Map();
  // En per schemadag de vaste weekdagen, om de datum tegen te houden.
  const vasteDagen = new Map();
  for (const d of db.prepare("SELECT id, name, weekdays FROM schema_days").all()) {
    const namen = db.prepare("SELECT name FROM schema_exercises WHERE day_id = ? ORDER BY sort_order").all(d.id).map((e) => e.name);
    schemaOefeningen.set(d.name.trim().toLowerCase(), namen);
    vasteDagen.set(d.name.trim().toLowerCase(), vasteWeekdagenVan(d));
  }
  // Conflicts are per discipline: a strength session and a ride on the same
  // day is a normal double day, not a clash.
  const existingOnDate = db.prepare(
    "SELECT * FROM planned_sessions WHERE date = ? AND status = 'gepland' AND discipline = ?"
  );

  const bestaat = db.prepare("SELECT 1 FROM planned_sessions WHERE id = ?");

  const created = [];
  const skipped = [];
  const waarschuwingen = [];
  const usedDates = new Set();

  proposals.forEach((p, i) => {
    const coachDatum = resolveDate(p.dag);
    if (!coachDatum) {
      skipped.push({ dag: p.dag, reden: "kon er geen datum van maken" });
      return;
    }
    // Noemt de coach een weekdag en een datum die niet bij elkaar passen, dan
    // geldt de weekdag, in dezelfde week als die datum. Het model denkt in
    // weekdagen en rekent de datum erbij uit, en dat rekenwerk ging steeds een
    // dag mis ("vrijdag 31 oktober" terwijl de 31e een zaterdag is), voor
    // cardio net zo goed als voor kracht. Binnen drie dagen blijven voorkomt
    // het oude probleem dat twee weken op elkaar klapten.
    const mismatch = weekdayMismatch(p.dag, coachDatum);
    const genoemdeDag = mismatch ? opVasteWeekdag(coachDatum, [mismatch.genoemd]) : coachDatum;
    // Een krachtdag met een vaste weekdag gaat daarna naar die weekdag, wat de
    // coach ook schreef. De prompt vraagt dat al, maar het model hield zich er
    // niet altijd aan; hier kan het niet meer misgaan. Behalve als je zelf om
    // die dag vroeg: dan is het een extra training en geen vergissing. Een
    // automatische ronde stelt zijn vraag zelf, dus daar telt opVerzoek niet.
    const opVerzoek = p.opVerzoek === true && !!entry.question && (entry.trigger_type || "handmatig") === "handmatig";
    const date = p.discipline === "kracht" && !opVerzoek
      ? opVasteWeekdag(genoemdeDag, vasteDagen.get(String(p.schemaDag || "").trim().toLowerCase()) || [])
      : genoemdeDag;

    if (inPauze(date)) {
      skipped.push({ dag: p.dag, datum: date, reden: "je hebt dan een pauze" });
      return;
    }

    // Two proposals for the same discipline on one day means the advice was
    // ambiguous. Keep the first and flag it rather than stacking silently.
    const dateKey = `${date}|${p.discipline}`;
    if (usedDates.has(dateKey)) {
      skipped.push({ dag: p.dag, datum: date, reden: "er stond al een voorstel voor deze dag" });
      return;
    }
    usedDates.add(dateKey);

    if (date !== genoemdeDag) {
      waarschuwingen.push({
        dag: p.dag,
        datum: date,
        melding: `${p.schemaDag} ligt vast op ${calc.weekdayNameForDate(date).toLowerCase()}; de coach zette hem op ${genoemdeDag}, verplaatst naar ${date}`,
      });
    } else if (mismatch) {
      waarschuwingen.push({
        dag: p.dag,
        datum: date,
        melding: `de coach noemde ${mismatch.genoemd.toLowerCase()} bij ${coachDatum}, maar dat is een ${mismatch.werkelijk.toLowerCase()} — de weekdag is aangehouden: ${date}`,
      });
    }

    const existing = existingOnDate.get(date, p.discipline);

    if (existing && existing.locked) {
      skipped.push({ dag: p.dag, datum: date, reden: "deze dag staat vast en is overgeslagen" });
      return;
    }

    const id = `plan-${coachEntryId}-${i}`;
    // Hetzelfde antwoord nog eens in de planning zetten: wat je al hebt
    // aangenomen, afgewezen of gedaan blijft zoals het is.
    if (bestaat.get(id)) {
      skipped.push({ dag: p.dag, datum: date, reden: "dit voorstel heb je al behandeld" });
      return;
    }
    // Modeluitvoer, dus allebei door de poort: een ondersoort die niet bestaat
    // wordt weggelaten, en een blokkenstructuur die niet klopt eveneens. Beter
    // geen label en geen bestand dan een verzonnen label en een bestand dat
    // iets anders voorschrijft dan er staat.
    const subType = veiligeOndersoort(p.fiets ?? p.subType, p.label);
    const surface = veiligeOndergrond(p.ondergrond ?? p.surface, p.label);
    const structuur = p.discipline === "cardio" ? normalizeStructure(p.blokken) : null;
    const krachtDoelen = p.discipline === "kracht"
      ? normalizeStrengthTargets(p.oefeningen, schemaOefeningen.get(String(p.schemaDag || "").trim().toLowerCase()))
      : null;
    insert.run(id, date, p.dag || null, p.label || "Anders", p.invulling || "", coachEntryId,
               existing ? existing.id : null, p.discipline,
               subType, surface, structuur ? JSON.stringify(structuur) : null, structuur ? "coach" : null,
               krachtDoelen ? JSON.stringify(krachtDoelen) : null);

    created.push({
      id,
      date,
      type: p.label,
      discipline: p.discipline,
      description: p.invulling,
      subType,
      surface,
      structuur,
      krachtDoelen,
      soort: existing ? "wijziging" : "nieuw",
      vervangt: existing
        ? { id: existing.id, type: existing.type, description: existing.description }
        : null,
    });
  });

  return {
    created,
    skipped,
    waarschuwingen,
    nieuw: created.filter((c) => c.soort === "nieuw").length,
    wijzigingen: created.filter((c) => c.soort === "wijziging").length,
    cardio: created.filter((c) => c.discipline === "cardio").length,
    kracht: created.filter((c) => c.discipline === "kracht").length,
  };
});

router.post("/from-coach", (req, res) => {
  try {
    res.status(201).json(createProposalsFromCoachEntry(req.body.coachEntryId));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

/** POST /api/planned/:id/lock  { locked } - protect a session from coach changes. */
router.post("/:id/lock", (req, res) => {
  const locked = req.body?.locked ? 1 : 0;
  db.prepare("UPDATE planned_sessions SET locked = ? WHERE id = ?").run(locked, req.params.id);
  res.json({ ok: true, locked: !!locked });
});

/**
 * POST /api/planned/:id/decline  { reason? }
 * Keeps the record instead of deleting it, so the coach can be told what was
 * turned down and why — otherwise it proposes the same thing again next time.
 */
router.post("/:id/decline", (req, res) => {
  db.prepare("UPDATE planned_sessions SET status = 'afgewezen', decline_reason = ? WHERE id = ?")
    .run(req.body?.reason || null, req.params.id);
  res.json({ ok: true });
});

/**
 * POST /api/planned/:id/accept  { replaceConflicting?: boolean }
 * Promotes a proposal to a real plan.
 */
router.post("/:id/accept", (req, res) => {
  const plan = db.prepare("SELECT * FROM planned_sessions WHERE id = ?").get(req.params.id);
  if (!plan) return res.status(404).json({ error: "Voorstel niet gevonden." });

  // A proposal that was framed as a change retires the session it replaces,
  // so accepting it swaps rather than stacks.
  if (plan.replaces_id) {
    db.prepare("DELETE FROM planned_sessions WHERE id = ? AND locked = 0").run(plan.replaces_id);
  }
  db.prepare("UPDATE planned_sessions SET status = 'gepland' WHERE id = ?").run(plan.id);

  // Accepting one at a time should end up in the same place as "accept all",
  // so the leftovers are worked out once the last proposal from this answer
  // has been dealt with — not per session, which would flag days the athlete
  // is still deciding about.
  let verouderd = [];
  if (plan.source_coach_entry_id) {
    const stillOpen = db
      .prepare("SELECT COUNT(*) c FROM planned_sessions WHERE status = 'voorgesteld' AND source_coach_entry_id = ?")
      .get(plan.source_coach_entry_id).c;
    if (stillOpen === 0) {
      const accepted = db
        .prepare("SELECT id FROM planned_sessions WHERE status = 'gepland' AND source_coach_entry_id = ?")
        .all(plan.source_coach_entry_id)
        .map((r) => r.id);
      verouderd = markSupersededSessions(accepted, plan.source_coach_entry_id);
    }
  }

  refreshCompletions();
  res.json({ ok: true, verouderd });
});

/**
 * Flags what an accepted plan leaves behind.
 *
 * A coach answer only touches the days it mentions — deliberately, because a
 * plan that gets rewritten on every question is not a plan. The side effect
 * was that a session from last week's advice kept standing on a day the new
 * advice left empty, and then the planner appears to contradict the coach: you
 * follow the new plan, and there is still a ride on Monday nobody asked for.
 *
 * Those leftovers are marked, not deleted. They stay in the plan exactly where
 * they were; they are only recognisable as remnants, with one click to clear
 * them or keep them. Deleting them outright would break the promise the rest
 * of the planner is built on — nothing changes unless the athlete says so.
 *
 * Deliberately narrow. Only sessions that
 *   - are still open (done and skipped are history),
 *   - are not locked (a fixed appointment is never a leftover),
 *   - came from a *different* coach answer (the athlete's own schedule and
 *     hand-planned sessions are theirs, not superseded advice),
 *   - and fall between today and the last day the new plan covers
 * are touched.
 *
 * And only when the answer covers more than one day. "Kan ik zaterdag een extra
 * training doen?" is an addition to the plan, not a replacement for it, so the
 * rest of the week stays exactly as valid as it was.
 */
function markSupersededSessions(acceptedIds, coachEntryId) {
  if (!coachEntryId || acceptedIds.length === 0) return [];

  const placeholders = acceptedIds.map(() => "?").join(",");
  const accepted = db.prepare(`SELECT * FROM planned_sessions WHERE id IN (${placeholders})`).all(...acceptedIds);
  const lastDate = accepted.map((a) => a.date).sort().at(-1);
  if (new Set(accepted.map((a) => a.date)).size < 2) return [];

  const keep = new Set(accepted.map((a) => a.id));
  const leftovers = db
    .prepare(
      `SELECT * FROM planned_sessions
        WHERE status = 'gepland' AND locked = 0
          AND date >= ? AND date <= ?
          AND source_coach_entry_id IS NOT NULL
          AND source_coach_entry_id != ?`
    )
    .all(calc.todayStr(), lastDate, coachEntryId)
    .filter((row) => !keep.has(row.id));

  const mark = db.prepare("UPDATE planned_sessions SET superseded_by = ? WHERE id = ?");
  leftovers.forEach((row) => mark.run(coachEntryId, row.id));
  // Serialized from the marked state, not the rows as they were read a moment
  // ago — otherwise the caller is handed leftovers that claim not to be stale.
  return leftovers.map((row) => serialize({ ...row, superseded_by: coachEntryId }));
}

/** POST /api/planned/accept-all - accept every outstanding proposal at once. */
router.post("/accept-all", (req, res) => {
  const proposals = db.prepare("SELECT * FROM planned_sessions WHERE status = 'voorgesteld'").all();
  const run = db.transaction(() => {
    proposals.forEach((p) => {
      if (p.replaces_id) {
        db.prepare("DELETE FROM planned_sessions WHERE id = ? AND locked = 0").run(p.replaces_id);
      }
      db.prepare("UPDATE planned_sessions SET status = 'gepland' WHERE id = ?").run(p.id);
    });
  });
  run();

  // Only when the whole batch comes from one answer. Proposals from two
  // different answers should not be possible (a new answer clears the old
  // ones), and guessing which of them supersedes what would be worse than
  // leaving it alone.
  const entryIds = [...new Set(proposals.map((p) => p.source_coach_entry_id).filter(Boolean))];
  const verouderd = entryIds.length === 1
    ? markSupersededSessions(proposals.map((p) => p.id), entryIds[0])
    : [];

  refreshCompletions();
  res.json({ geaccepteerd: proposals.length, verouderd });
});

/**
 * POST /api/planned/verouderd/opruimen
 * Removes the leftovers in one go — the point of flagging them.
 */
router.post("/verouderd/opruimen", (req, res) => {
  const result = db
    .prepare("DELETE FROM planned_sessions WHERE superseded_by IS NOT NULL AND status = 'gepland' AND locked = 0")
    .run();
  res.json({ verwijderd: result.changes });
});

/**
 * POST /api/planned/:id/behouden
 * "I know it is from older advice, I am doing it anyway." Clears the flag so
 * the session stops being marked, without touching anything else.
 */
router.post("/:id/behouden", (req, res) => {
  db.prepare("UPDATE planned_sessions SET superseded_by = NULL WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

/**
 * POST /api/planned/from-schema  { from, to }
 *
 * Fills a date range with the athlete's own fixed schedule — the strength days
 * and cardio slots they set up under Schema. No AI involved: if you've already
 * decided you train Tuesday and Thursday, waiting for a coach answer to see
 * that in your planner is backwards.
 *
 * Existing sessions are never overwritten; only empty slots are filled, so
 * running this twice is harmless and it can't clobber a coach proposal you
 * accepted or a session you locked.
 */
router.post("/from-schema", (req, res) => {
  const from = req.body?.from || calc.todayStr();
  const to = req.body?.to;
  if (!to) return res.status(400).json({ error: "Geef een einddatum mee." });

  const strengthDays = db.prepare("SELECT * FROM schema_days WHERE weekdays IS NOT NULL AND weekdays != ''").all();
  // Describe the session by its exercises rather than a placeholder, so the
  // planner is useful on its own without waiting for a coach answer.
  const exercisesFor = db.prepare(
    "SELECT name, target_sets, target_reps FROM schema_exercises WHERE day_id = ? ORDER BY sort_order"
  );
  const describeStrengthDay = (dayId) => {
    const rows = exercisesFor.all(dayId);
    if (rows.length === 0) return "volgens je vaste schema";
    return rows.map((e) => `${e.name} ${e.target_sets}x${e.target_reps}`).join(" · ");
  };
  const cardioDays = db.prepare("SELECT * FROM schema_cardio_days").all();

  if (strengthDays.length === 0 && cardioDays.length === 0) {
    return res.status(400).json({
      error: "Er staan nog geen vaste dagen in je schema. Vink bij Instellingen → Schema en app per trainingsdag de weekdag(en) aan.",
    });
  }

  const existing = db.prepare(
    "SELECT date, discipline FROM planned_sessions WHERE date >= ? AND date <= ? AND status IN ('gepland','voorgesteld')"
  ).all(from, to);
  const taken = new Set(existing.map((e) => `${e.date}|${e.discipline || "cardio"}`));

  const insert = db.prepare(
    `INSERT INTO planned_sessions (id, date, weekday, type, description, status, discipline, time_of_day)
     VALUES (?, ?, ?, ?, ?, 'gepland', ?, ?)`
  );

  const created = [];
  const cursor = new Date(from + "T00:00:00");
  const end = new Date(to + "T00:00:00");

  // Sessions generated by an earlier version carry a placeholder description.
  // Repair those in place rather than leaving them uninformative — scoped to
  // rows this endpoint created, so nothing the athlete or coach wrote is touched.
  const bijgewerkt = [];
  const placeholders = db
    .prepare(
      `SELECT id, type FROM planned_sessions
       WHERE date >= ? AND date <= ? AND discipline = 'kracht'
         AND description = 'volgens je vaste schema' AND id LIKE 'plan-schema-%'`
    )
    .all(from, to);
  placeholders.forEach((row) => {
    const day = strengthDays.find((d) => d.name === row.type);
    if (!day) return;
    const description = describeStrengthDay(day.id);
    if (description === "volgens je vaste schema") return;
    db.prepare("UPDATE planned_sessions SET description = ? WHERE id = ?").run(description, row.id);
    bijgewerkt.push(row.id);
  });

  while (cursor <= end) {
    const iso = toIso(cursor);
    const weekday = calc.weekdayNameForDate(iso);
    cursor.setDate(cursor.getDate() + 1);
    if (inPauze(iso)) continue;

    strengthDays.forEach((d) => {
      const days = (d.weekdays || "").split(",").filter(Boolean);
      if (!days.includes(weekday)) return;
      if (taken.has(`${iso}|kracht`)) return;
      const id = `plan-schema-k-${d.id}-${iso}`;
      insert.run(id, iso, weekday, d.name, describeStrengthDay(d.id), "kracht", d.time_of_day || null);
      taken.add(`${iso}|kracht`);
      created.push({ date: iso, discipline: "kracht", type: d.name });
    });

    cardioDays.forEach((c) => {
      if (c.weekday !== weekday) return;
      if (taken.has(`${iso}|cardio`)) return;
      const id = `plan-schema-c-${c.id}-${iso}`;
      insert.run(id, iso, weekday, c.type, c.notes || "volgens je vaste schema", "cardio", c.time_of_day || null);
      taken.add(`${iso}|cardio`);
      created.push({ date: iso, discipline: "cardio", type: c.type });
    });
  }

  refreshCompletions();
  res.status(201).json({
    aangemaakt: created.length,
    bijgewerkt: bijgewerkt.length,
    kracht: created.filter((c) => c.discipline === "kracht").length,
    cardio: created.filter((c) => c.discipline === "cardio").length,
    details: created,
  });
});

/**
 * PATCH /api/planned/:id/move  { date }
 *
 * Moves a session to another day. Life happens: a ride gets rained off, work
 * runs late. Deleting and re-creating would lose the coach's description and
 * the link to the answer it came from, so move it instead.
 */
router.patch("/:id/move", (req, res) => {
  const { date } = req.body || {};
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: "Geef een geldige datum (JJJJ-MM-DD)." });
  }

  const plan = db.prepare("SELECT * FROM planned_sessions WHERE id = ?").get(req.params.id);
  if (!plan) return res.status(404).json({ error: "Training niet gevonden." });

  // Terug in de tijd kan alleen naar een dag waarop je echt trainde. Anders zet
  // de automaat hem meteen op overgeslagen en lijkt de knop niets te doen.
  if (date < calc.todayStr()) {
    const bezet = new Set(
      db.prepare("SELECT completed_cardio_log_id AS id FROM planned_sessions WHERE completed_cardio_log_id IS NOT NULL AND id != ?")
        .all(plan.id).map((r) => r.id)
    );
    if (!findCompletion({ ...plan, date }, bezet)) {
      return res.status(400).json({ error: "Op die dag staat geen training die hierbij past. Kies vandaag of een latere dag." });
    }
  }

  const clash = db
    .prepare(
      "SELECT * FROM planned_sessions WHERE date = ? AND discipline = ? AND status = 'gepland' AND id != ?"
    )
    .get(date, plan.discipline || "cardio", plan.id);

  // Remember where it came from: a day the athlete emptied on purpose should
  // not be treated by the coach as simply free.
  // Moving a session is the athlete claiming it, so it stops counting as a
  // leftover from older advice — they have just decided when to do it.
  db.prepare(
    `UPDATE planned_sessions
     SET date = ?, weekday = ?, status = 'gepland',
         completed_cardio_log_id = NULL, superseded_by = NULL, auto_skipped = 0,
         moved_from = COALESCE(moved_from, ?), moved_at = ?
     WHERE id = ?`
  ).run(date, calc.weekdayNameForDate(date), plan.date, new Date().toISOString(), plan.id);

  // Moving onto a day that's already trained should count as done straight away.
  refreshCompletions();

  res.json({
    ok: true,
    date,
    // Reported rather than blocked: two sessions in a day is a legitimate
    // choice, and the athlete can see it in the planner.
    waarschuwing: clash
      ? `Er stond al een ${clash.discipline === "kracht" ? "krachttraining" : "cardiosessie"} op ${date}.`
      : null,
  });
});

/** GET /api/planned/vooruit - je vorm op de dagen die komen, uit deze planning. */
router.get("/vooruit", (req, res) => {
  const { vormVooruit } = require("../lib/vormVooruit");
  res.json(vormVooruit());
});

/** POST /api/planned - add a session yourself, without going via the coach. */
router.post("/", (req, res) => {
  const { date, type, description, durationMin, intensity, discipline, subType, surface } = req.body || {};
  if (!date || !type) return res.status(400).json({ error: "Datum en type zijn verplicht." });
  const id = `plan-manual-${Date.now()}`;
  db.prepare(
    `INSERT INTO planned_sessions (id, date, weekday, type, description, duration_min, intensity, status, discipline, sub_type, surface)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'gepland', ?, ?, ?)`
  ).run(id, date, calc.weekdayNameForDate(date), type, description || "", durationMin ?? null,
        intensity ?? null, discipline === "kracht" ? "kracht" : "cardio",
        veiligeOndersoort(subType, type), veiligeOndergrond(surface, type));
  refreshCompletions();
  res.status(201).json({ id });
});

/* ------------------- trainingsbestand voor de trainer ------------------ */

/**
 * GET /api/planned/:id/trainingsbestand?formaat=zwo
 *
 * Een geplande sessie als bestand voor de indoortrainer. ROUVY leest .zwo,
 * .erg en .mrc; .zwo is de standaard omdat intervallen daarin als intervallen
 * blijven staan en de aanwijzing van de coach als tekstcue meegaat.
 *
 * Alleen als er een blokkenstructuur ligt. Een sessie met enkel "duurrit van
 * twee uur" levert geen bestand op, en dat is het eerlijke antwoord: wat de
 * weerstand dan per minuut moet zijn staat nergens.
 */
router.get("/:id/trainingsbestand", (req, res) => {
  const row = db.prepare("SELECT * FROM planned_sessions WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Geplande sessie niet gevonden." });

  const blokken = row.structure_json ? JSON.parse(row.structure_json) : null;
  if (!blokken) {
    return res.status(409).json({
      error: "Deze training heeft nog geen blokkenstructuur, dus er is geen bestand van te maken.",
      hint: "Laat de structuur eerst opstellen via POST /api/planned/:id/structuur, en controleer hem.",
    });
  }

  const formaat = String(req.query.formaat || "zwo").toLowerCase();
  const profile = db.prepare("SELECT ftp FROM profile WHERE id = 1").get();
  const naam = `${calc.formatDateNL(row.date)} ${row.type}`.trim();

  try {
    const bestand = renderWorkoutFile(blokken, {
      format: formaat,
      naam,
      beschrijving: row.description || "",
      ftp: profile?.ftp ?? null,
      sport: calc.baseSportOf(row.type) === "Hardlopen" ? "run" : "bike",
    });
    res.setHeader("Content-Type", bestand.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${bestand.bestandsnaam}"`);
    res.send(bestand.inhoud);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/planned/:id/structuur
 *
 * Zet de omschrijving van een geplande training om in blokken.
 *
 * Dit is een modelaanroep en geen parser, om één reden: "2x20 min op 95% met
 * 10 min los ertussen" is prima te lezen, maar "een uurtje opbouwend met wat
 * versnellingen" ook, en een reguliere expressie die het eerste aankan doet
 * net alsof hij het tweede ook snapt. Het antwoord wordt NIET meteen gebruikt
 * — het gaat terug naar de interface, de sporter ziet de blokken, en pas als
 * hij ze bevestigt (PUT) komen ze in de planning. Een trainingsbestand dat
 * iets anders voorschrijft dan er staat merk je pas halverwege een interval.
 */
router.post("/:id/structuur", async (req, res) => {
  const row = db.prepare("SELECT * FROM planned_sessions WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Geplande sessie niet gevonden." });
  if ((row.discipline || "cardio") !== "cardio") {
    return res.status(400).json({ error: "Alleen cardiotrainingen worden een trainingsbestand." });
  }
  if (!row.description || !row.description.trim()) {
    return res.status(400).json({ error: "Deze training heeft geen omschrijving om blokken uit te halen." });
  }

  const profile = db.prepare("SELECT ftp, max_hr FROM profile WHERE id = 1").get();

  const systemPrompt =
    "Je zet de omschrijving van één trainingssessie om in een blokkenstructuur voor een indoortrainer. " +
    "Je verzint geen training: je schrijft alleen op wat er in de omschrijving staat, in blokken. " +
    "Intensiteit druk je uit in procenten van FTP (drempelvermogen). Staat er een wattage in de omschrijving en is ftp bekend, reken dat dan om naar een percentage. " +
    "Staat er een hartslagzone of een woord als 'duurtempo', 'tempo' of 'drempel', gebruik dan de gangbare omrekening: herstel 50-60%, duur 60-75%, tempo 76-90%, drempel 91-105%, VO2max 106-120%. " +
    "Begin met een warmup en eindig met een cooldown als de omschrijving die noemt of duidelijk veronderstelt bij een intensieve training; voeg ze niet toe aan een rustige duurrit die al een lengte heeft. " +
    "Is de omschrijving te vaag om blokken van te maken (bijvoorbeeld alleen 'rustig uurtje' zonder verdere aanwijzing), geef dan één duurblok met de genoemde duur en intensiteit, of een leeg blokken-array als zelfs dat niet kan. Verzin NOOIT intervallen die er niet staan. " +
    "De som van alle blokken moet ongeveer overeenkomen met de genoemde totale duur. " +
    "Antwoord UITSLUITEND met geldig JSON, zonder markdown: " +
    '{"blokken": [{"soort": "warmup"|"duur"|"interval"|"herstel"|"cooldown"|"vrij", "minuten": number, "pctFtp": number, "pctFtpTot": number|null, "herhalingen": number|null, "aanMinuten": number|null, "uitMinuten": number|null, "aanPctFtp": number|null, "uitPctFtp": number|null, "tekst": string|null}], "toelichting": string}. ' +
    "Bij soort 'interval' vul je herhalingen, aanMinuten, uitMinuten, aanPctFtp en uitPctFtp, en laat je minuten en pctFtp weg. Bij alle andere soorten vul je minuten en pctFtp. pctFtpTot alleen bij warmup of cooldown die oploopt of afloopt. " +
    "tekst is een korte aanwijzing die in de trainer wordt getoond, maximaal ongeveer tien woorden, of null. " +
    "toelichting: één zin over hoe je de omschrijving hebt gelezen, zodat de cliënt kan controleren of dat klopt.";

  const payload = {
    datum: row.date,
    type: row.type,
    omschrijving: row.description,
    geplandeDuurMin: row.duration_min ?? null,
    intensiteit: row.intensity ?? null,
    ftp: profile?.ftp ?? null,
    maxHartslag: profile?.max_hr ?? null,
  };

  try {
    const { callCoachModel } = require("../lib/llmProvider");
    const { rawText } = await callCoachModel({
      systemPrompt,
      userContent: JSON.stringify(payload),
      maxTokens: 900,
      responseSchema: {
        type: "OBJECT",
        properties: {
          blokken: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                soort: { type: "STRING" },
                minuten: { type: "NUMBER" },
                pctFtp: { type: "NUMBER" },
                pctFtpTot: { type: "NUMBER" },
                herhalingen: { type: "NUMBER" },
                aanMinuten: { type: "NUMBER" },
                uitMinuten: { type: "NUMBER" },
                aanPctFtp: { type: "NUMBER" },
                uitPctFtp: { type: "NUMBER" },
                tekst: { type: "STRING" },
              },
              required: ["soort"],
            },
          },
          toelichting: { type: "STRING" },
        },
        required: ["blokken"],
      },
    });

    let parsed = null;
    try {
      parsed = JSON.parse(rawText.replace(/^```json\s*/i, "").replace(/^```\s*/, "").replace(/```\s*$/, "").trim());
    } catch {
      parsed = null;
    }

    const blokken = normalizeStructure(parsed?.blokken);
    if (!blokken) {
      return res.status(422).json({
        error: "Hier is geen blokkenstructuur uit te halen. Vul de blokken zelf aan, of houd het bij de omschrijving.",
        toelichting: parsed?.toelichting || null,
      });
    }

    // Bewust nog niet opgeslagen: eerst zien, dan bevestigen met PUT.
    res.json({
      blokken,
      toelichting: parsed?.toelichting || null,
      samenvatting: describeStructure(blokken, profile?.ftp ?? null),
      bron: "coach-omzetting",
      nogNietOpgeslagen: true,
    });
  } catch (err) {
    // De reden hoort zichtbaar te zijn. "Omzetten mislukt" zonder meer liet
    // niemand zien of de API-sleutel ontbrak, de daglimiet op was, of het
    // model iets onbruikbaars terugstuurde.
    const reden = err.message || "onbekende fout";
    const configuratie = /API[_-]?sleutel|API_KEY|ontbreekt|LLM_PROVIDER/i.test(reden);
    const limiet = /limiet|te snel|wacht|budget/i.test(reden);
    res.status(configuratie || limiet ? 400 : 502).json({
      error: "Omzetten mislukt",
      details: reden,
      hint: configuratie
        ? "Dit is een instelling op de server, geen fout in de training."
        : limiet
          ? "Probeer het zo nog eens."
          : "Je kunt de blokken ook zelf invullen, of het bij de omschrijving laten.",
    });
  }
});

/**
 * PUT /api/planned/:id/structuur  { blokken }
 *
 * De structuur zoals de sporter hem heeft goedgekeurd of aangepast. Gaat door
 * dezelfde poort als modeluitvoer: wat niet klopt wordt niet opgeslagen.
 */
router.put("/:id/structuur", (req, res) => {
  const row = db.prepare("SELECT id FROM planned_sessions WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Geplande sessie niet gevonden." });

  // Expliciet leegmaken mag: dan is er weer geen bestand, en dat is duidelijk.
  if (req.body?.blokken === null) {
    db.prepare("UPDATE planned_sessions SET structure_json = NULL, structure_source = NULL WHERE id = ?").run(row.id);
    return res.json({ structuur: null });
  }

  const blokken = normalizeStructure(req.body?.blokken);
  if (!blokken) {
    return res.status(400).json({
      error: "Geen bruikbare blokken. Elk blok heeft een soort, een duur en een doelintensiteit in procenten van je FTP.",
    });
  }
  db.prepare("UPDATE planned_sessions SET structure_json = ?, structure_source = ? WHERE id = ?")
    .run(JSON.stringify(blokken), req.body?.bron || "handmatig", row.id);

  const profile = db.prepare("SELECT ftp FROM profile WHERE id = 1").get();
  res.json({ structuur: blokken, samenvatting: describeStructure(blokken, profile?.ftp ?? null) });
});

// PATCH /api/planned/:id  { status }  - manual override
router.patch("/:id", (req, res) => {
  const { status } = req.body;
  if (!["voorgesteld", "gepland", "gedaan", "overgeslagen", "afgewezen"].includes(status)) {
    return res.status(400).json({ error: "Ongeldige status." });
  }
  // Reopening a session must also release the workout it was tied to.
  // Leaving the link in place kept that workout marked as "already claimed",
  // so the automatic sweep could never match it again and the session stayed
  // open forever — the exact symptom of a ride that refused to tick itself off
  // after being undone or moved.
  const reopening = status === "gepland" || status === "voorgesteld";
  if (reopening) {
    db.prepare("UPDATE planned_sessions SET status = ?, completed_cardio_log_id = NULL, auto_skipped = 0 WHERE id = ?")
      .run(status, req.params.id);
    refreshCompletions(); // it may well be completable again straight away
  } else {
    // Een status die de sporter zelf zet is een beslissing, geen gevolg van
    // ontbrekende gegevens: auto_skipped gaat uit, zodat de automaat er
    // afblijft. Dat geldt voor "toch gedaan" net zo goed als voor "overslaan".
    db.prepare("UPDATE planned_sessions SET status = ?, auto_skipped = 0 WHERE id = ?")
      .run(status, req.params.id);
  }
  res.json({ ok: true });
});

// DELETE /api/planned/:id
router.delete("/:id", (req, res) => {
  db.prepare("DELETE FROM planned_sessions WHERE id = ?").run(req.params.id);
  res.status(204).end();
});

/**
 * Upcoming committed sessions, for the coach payload — so new advice can build
 * on the existing plan instead of proposing a fresh week over the top of it.
 */
function getRecentDeclines(days = 14) {
  const from = new Date();
  from.setDate(from.getDate() - days);
  return db
    .prepare("SELECT * FROM planned_sessions WHERE status = 'afgewezen' AND date >= ? ORDER BY date")
    .all(calc.toDateStr(from))
    .map((r) => ({ datum: r.date, type: r.type, voorstel: r.description, reden: r.decline_reason }));
}

/**
 * Sessions the athlete moved in the last fortnight, with the day they came
 * from. The coach needs both halves: the new day is now taken, and the old day
 * was emptied deliberately rather than by accident.
 */
function getRecentMoves(days = 14) {
  const since = new Date();
  since.setDate(since.getDate() - days);
  return db
    .prepare(
      `SELECT * FROM planned_sessions
       WHERE moved_from IS NOT NULL AND moved_at >= ?
       ORDER BY moved_at DESC`
    )
    .all(since.toISOString())
    .map((r) => ({
      type: r.type,
      discipline: r.discipline || "cardio",
      vanDatum: r.moved_from,
      naarDatum: r.date,
      status: r.status,
    }));
}

/**
 * Wat er de afgelopen weken gepland stond en wat daarvan terechtkwam.
 *
 * De coach zag alleen losse trainingen en de planning vooruit. Dat een sessie
 * was overgeslagen, of een half uur korter uitviel dan bedoeld, kon hij niet
 * weten, en dus ook niet meenemen in wat hij daarna voorstelt.
 */
function getPlanVersusGedaan(days = 21) {
  refreshCompletions();
  const from = new Date();
  from.setDate(from.getDate() - days);
  const rijen = db
    .prepare(
      `SELECT * FROM planned_sessions
       WHERE status IN ('gedaan', 'overgeslagen') AND date >= ? AND date <= ? ORDER BY date`
    )
    .all(calc.toDateStr(from), calc.todayStr())
    .filter((r) => r.status === "gedaan" || !inPauze(r.date));
  if (!rijen.length) return null;

  const cardio = db.prepare("SELECT * FROM cardio_logs WHERE id = ?");
  const kracht = db.prepare("SELECT * FROM workout_logs WHERE id = ?");
  const sets = db.prepare(
    `SELECT e.name, s.weight, s.reps FROM workout_log_exercises e
     JOIN workout_log_sets s ON s.exercise_id = e.id
     WHERE e.workout_log_id = ? ORDER BY e.sort_order, s.sort_order`
  );
  const gedaanBij = (plan) => {
    if (!plan.completedCardioLogId) return null;
    if (plan.discipline === "kracht") {
      const log = kracht.get(plan.completedCardioLogId);
      if (!log) return null;
      const perOefening = new Map();
      sets.all(log.id).forEach((s) => perOefening.set(s.name, [...(perOefening.get(s.name) || []), `${s.weight}kg x ${s.reps}`]));
      return {
        dag: log.day_name, duurMin: log.duration_min, rpe: log.rpe, notities: log.notes,
        oefeningen: [...perOefening].map(([naam, s]) => ({ naam, sets: s })),
      };
    }
    const log = cardio.get(plan.completedCardioLogId);
    return log && {
      type: log.type, duurMin: log.duration_min, gemHartslag: log.avg_hr,
      gemVermogen: log.avg_power, genormaliseerdVermogen: log.weighted_avg_power, rpe: log.rpe, notities: log.notes,
    };
  };

  return {
    gedaan: rijen.filter((r) => r.status === "gedaan").length,
    overgeslagen: rijen.filter((r) => r.status === "overgeslagen").length,
    sessies: rijen.map((rij) => {
      const plan = serialize(rij);
      const tekst = plan.description || "";
      return {
        datum: plan.date,
        discipline: plan.discipline,
        gepland: {
          type: plan.type,
          invulling: tekst.length > 200 ? `${tekst.slice(0, 200)}…` : tekst,
          duurMin: plan.durationMin,
          ...(plan.krachtDoelen ? { oefeningen: plan.krachtDoelen } : {}),
        },
        status: plan.status,
        // De automaat zet een sessie op overgeslagen als er niets gelogd is.
        // Dat is iets anders dan een sporter die er zelf voor koos.
        ...(plan.status === "overgeslagen" ? { zelfOvergeslagen: !rij.auto_skipped } : {}),
        gedaan: gedaanBij(plan),
      };
    }),
  };
}

function getUpcomingPlan(days = 14) {
  const today = calc.todayStr();
  const until = new Date();
  until.setDate(until.getDate() + days);
  return db
    .prepare(
      "SELECT * FROM planned_sessions WHERE status = 'gepland' AND date >= ? AND date <= ? ORDER BY date"
    )
    .all(today, calc.toDateStr(until))
    .map(serialize)
    .filter((p) => !p.inPauze);
}

module.exports = { router, resolveDate, weekdayMismatch, refreshCompletions, getUpcomingPlan, getRecentDeclines, getRecentMoves, getPlanVersusGedaan, createProposalsFromCoachEntry, markSupersededSessions, opVasteWeekdag, vasteWeekdagenVan };
