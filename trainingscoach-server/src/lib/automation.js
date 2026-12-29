"use strict";

/**
 * automation.js — decides *whether* the coach should be consulted, not what it
 * should say.
 *
 * Kept as pure functions with no database or network access, so the thresholds
 * can be tested directly. That matters: get these wrong and the app either
 * nags after every ride or stays silent through an overtraining spiral.
 *
 * The guiding principle is the same one that governs the planner — stability
 * over optimisation. A signal has to be genuinely out of the ordinary before
 * it's worth interrupting a plan the athlete already committed to.
 */

// calculations.js is equally pure (no db, no network), so leaning on it for
// date formatting keeps this module testable while avoiding a second, subtly
// different copy of the timezone-safe date logic.
const calc = require("./calculations");

const DEFAULTS = {
  // Training Stress Balance. Sustained deep negatives mean accumulated fatigue;
  // a long stretch of high positives usually means the plan has gone too easy.
  //
  // De grenzen schalen mee met je fitheid. Bij een fitheid van 20 kan je vorm
  // nooit boven +20 komen, dus een vaste grens van +20 ging nooit af, ook niet
  // na vijf weken niets doen. Hetzelfde aan de andere kant: drie keer zoveel
  // trainen als je gewend bent bleef boven de -25.
  tsbOverreachingBelow: -25,
  overreachingShareOfCtl: 0.65,
  overreachingAtLeast: -15,
  tsbDetrainingAbove: 20,
  detrainingShareOfCtl: 0.4,
  detrainingAtLeast: 4,
  tsbDetrainingDays: 10,

  // Recovery markers are judged against the athlete's own baseline, never
  // against absolute numbers — a resting HR of 55 means nothing in isolation.
  restingHrAboveBaseline: 5,
  hrvBelowBaselineFactor: 0.9,
  recoveryConsecutiveDays: 2,

  // Twee dagen op rij is de regel voor een afwijking die net buiten normaal
  // valt — één slechte nacht is ruis. Maar een nacht die er fors uitspringt is
  // geen ruis, en daarop twee dagen wachten betekent dat het advies pas komt
  // als de training van vandaag al gereden is. Deze grenzen liggen bewust
  // flink hoger dan die hierboven, zodat alleen echte uitschieters ze halen.
  restingHrSingleNightAbove: 10,
  hrvSingleNightFactor: 0.8,

  // Slaapduur schommelt meer dan hartslag, dus hier pas na drie nachten.
  shortNightsInARow: 3,
  shortNightMinutesBelow: 45,

  // Missing the occasional session is normal; a pattern is worth discussing.
  missedSessionsIn7Days: 2,

  // Twee trainingen op rij die zoveel RPE-punten zwaarder voelden dan normaal.
  feltHarderBy: 1.5,

  // Close enough to an event that the plan should be tapering.
  eventWithinDays: 14,
};

function averageOf(rows, key) {
  const values = rows.map((r) => r[key]).filter((v) => v !== null && v !== undefined && !isNaN(v));
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Je eigen normaal over deze nachten; dezelfde maat als het scherm Herstel. */
function normaalVan(rows, key) {
  return calc.eigenNormaal(rows.map((r) => r[key]).filter((v) => v !== null && v !== undefined && !isNaN(v)))?.normaal ?? null;
}

/**
 * Evaluates every trigger and returns the ones that fired.
 *
 * @param {object} input
 * @param {Array}  input.loadSeries  - output of computeTrainingLoadSeries (may be null)
 * @param {object} [input.vorm]      - output of computeForm; falls back to the TSB in loadSeries
 * @param {Array}  input.wellness    - daily rows, newest first
 * @param {Array}  input.plans       - planned sessions (any status)
 * @param {Array}  input.events      - upcoming events with { name, date, daysUntil }
 * @param {string} input.today       - YYYY-MM-DD
 * @param {object} [input.thresholds]
 * @returns {Array<{code: string, reason: string, severity: 'hoog'|'gemiddeld'}>}
 */
function detectSignals({ loadSeries, vorm = null, wellness = [], plans = [], events = [], gevoel = [], today, thresholds = {} }) {
  const t = { ...DEFAULTS, ...thresholds };
  const signals = [];

  /* ---------------------------- training load --------------------------- */

  if (loadSeries && loadSeries.length > 0) {
    const current = loadSeries[loadSeries.length - 1];

    const stand = vorm ? vorm.totaal : current.tsb;
    const ondergrens = Math.max(t.tsbOverreachingBelow, Math.min(t.overreachingAtLeast, -t.overreachingShareOfCtl * current.ctl));
    if (stand <= ondergrens) {
      signals.push({
        code: "tsb_laag",
        severity: "hoog",
        reason: vorm?.herstel?.punten < 0
          ? `Je vorm is ${stand}: ${vorm.training} door training en ${vorm.herstel.punten} door slaap en herstel.`
          : `Je vorm is ${stand} — dat is flink vermoeid voor wat je gewend bent.`,
      });
    }

    // Detraining is only meaningful if it persists; a couple of rest days
    // after a hard block are exactly what should happen.
    const recent = loadSeries.slice(-t.tsbDetrainingDays);
    if (
      recent.length === t.tsbDetrainingDays &&
      recent.every((d) => d.tsb >= Math.min(t.tsbDetrainingAbove, Math.max(t.detrainingAtLeast, t.detrainingShareOfCtl * d.ctl)))
    ) {
      signals.push({
        code: "tsb_hoog",
        severity: "gemiddeld",
        reason: `Je bent al ${t.tsbDetrainingDays} dagen erg uitgerust (vorm door training +${current.tsb}) en je fitheid zakt. Er is ruimte om rustig op te bouwen.`,
      });
    }
  }

  /* ------------------------------- recovery ----------------------------- */

  if (wellness.length >= 7) {
    const sorted = [...wellness].sort((a, b) => (a.date > b.date ? -1 : 1)); // newest first
    const recent = sorted.slice(0, t.recoveryConsecutiveDays);
    const baseline = sorted.slice(t.recoveryConsecutiveDays, 28);

    if (baseline.length >= 5) {
      // Nachthartslag als die er is, anders Garmins dagwaarde. Dat is dezelfde
      // voorkeur als computeRestingHrBaseline aanhoudt, en om dezelfde reden:
      // de dagwaarde zakt mee met een rustige middag, dus die vergelijkt een
      // slechte nacht met iets anders dan een goede nacht. Deze twee mogen
      // niet door elkaar lopen binnen één vergelijking, dus het veld wordt
      // één keer gekozen en daarna consequent gebruikt.
      const nachtOveral = (rows) => rows.some((r) => r.sleeping_hr != null);
      const hrVeld = nachtOveral(recent) && nachtOveral(baseline) ? "sleeping_hr" : "resting_hr";
      const hrNaam = hrVeld === "sleeping_hr" ? "Nachthartslag" : "Rusthartslag";

      const baseRestingHr = normaalVan(baseline, hrVeld);
      const baseHrv = normaalVan(baseline, "hrv_ms");

      // De uitschietercontrole gaat uitdrukkelijk over de laatste nacht, dus
      // die wordt los gepakt: in de gefilterde lijst hierboven zou een nacht
      // zonder meting de dag ervóór op plek nul zetten, en dan zou "vannacht"
      // over eergisteren gaan.
      const laatsteNachtHr = sorted[0]?.[hrVeld] ?? null;
      const laatsteNachtHrv = sorted[0]?.hrv_ms ?? null;

      const recentRestingHr = recent.map((r) => r[hrVeld]).filter((v) => v != null);
      const hrMeerdereDagen =
        baseRestingHr !== null &&
        recentRestingHr.length === t.recoveryConsecutiveDays &&
        recentRestingHr.every((v) => v >= baseRestingHr + t.restingHrAboveBaseline);

      if (hrMeerdereDagen) {
        signals.push({
          code: "rusthartslag_hoog",
          severity: "hoog",
          reason: `${hrNaam} ligt ${t.recoveryConsecutiveDays} dagen op rij minstens ${t.restingHrAboveBaseline} slagen boven je basislijn (${Math.round(baseRestingHr)}).`,
        });
      } else if (
        baseRestingHr !== null &&
        laatsteNachtHr !== null &&
        laatsteNachtHr >= baseRestingHr + t.restingHrSingleNightAbove
      ) {
        // Eén nacht, maar fors. Niet als het patroon hierboven al afging —
        // dan zou dezelfde constatering twee keer in het signaal staan.
        signals.push({
          code: "rusthartslag_uitschieter",
          severity: "hoog",
          reason: `${hrNaam} was vannacht ${Math.round(laatsteNachtHr)} tegen een basislijn van ${Math.round(baseRestingHr)} — ${Math.round(laatsteNachtHr - baseRestingHr)} slagen hoger.`,
        });
      }

      const recentHrv = recent.map((r) => r.hrv_ms).filter((v) => v != null);
      const hrvMeerdereDagen =
        baseHrv !== null &&
        recentHrv.length === t.recoveryConsecutiveDays &&
        recentHrv.every((v) => v <= baseHrv * t.hrvBelowBaselineFactor);

      if (hrvMeerdereDagen) {
        signals.push({
          code: "hrv_laag",
          severity: "hoog",
          reason: `HRV ligt ${t.recoveryConsecutiveDays} dagen op rij onder ${Math.round(t.hrvBelowBaselineFactor * 100)}% van je basislijn (${Math.round(baseHrv)} ms).`,
        });
      } else if (
        baseHrv !== null &&
        laatsteNachtHrv !== null &&
        laatsteNachtHrv <= baseHrv * t.hrvSingleNightFactor
      ) {
        signals.push({
          code: "hrv_uitschieter",
          severity: "hoog",
          reason: `HRV was vannacht ${Math.round(laatsteNachtHrv)} ms tegen een basislijn van ${Math.round(baseHrv)} ms.`,
        });
      }
    }
  }

  const nachten = [...wellness]
    .sort((a, b) => (a.date > b.date ? -1 : 1))
    .filter((w) => w.sleep_minutes != null);
  const laatsteNachten = nachten.slice(0, t.shortNightsInARow);
  const eerdereNachten = nachten.slice(t.shortNightsInARow, 28);
  if (laatsteNachten.length === t.shortNightsInARow && eerdereNachten.length >= 5) {
    const normaal = normaalVan(eerdereNachten, "sleep_minutes");
    if (laatsteNachten.every((w) => w.sleep_minutes <= normaal - t.shortNightMinutesBelow)) {
      const uren = (min) => `${Math.floor(min / 60)}u${String(Math.round(min % 60)).padStart(2, "0")}`;
      signals.push({
        code: "slaap_kort",
        severity: "hoog",
        reason: `Je sliep ${t.shortNightsInARow} nachten op rij te kort: gemiddeld ${uren(Math.round(averageOf(laatsteNachten, "sleep_minutes")))} tegen normaal ${uren(Math.round(normaal))}.`,
      });
    }
  }

  /* ----------------------------- plan adherence ------------------------- */

  const weekAgo = new Date(today + "T00:00:00");
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekAgoStr = calc.toDateStr(weekAgo);
  const missed = plans.filter(
    (p) => p.status === "overgeslagen" && p.date >= weekAgoStr && p.date < today
  );
  if (missed.length >= t.missedSessionsIn7Days) {
    signals.push({
      code: "gemiste_sessies",
      severity: "gemiddeld",
      reason: `${missed.length} geplande sessies niet gedaan in de afgelopen week — het plan sluit misschien niet aan.`,
    });
  }

  /* ------------------------------ hoe het voelt ------------------------- */

  const tienDagenTerug = new Date(today + "T00:00:00");
  tienDagenTerug.setDate(tienDagenTerug.getDate() - 10);
  const laatsteTwee = gevoel.filter((g) => g.date >= calc.toDateStr(tienDagenTerug)).slice(-2);
  if (laatsteTwee.length === 2 && laatsteTwee.every((g) => g.verschil >= t.feltHarderBy)) {
    signals.push({
      code: "voelt_zwaar",
      severity: "gemiddeld",
      reason: `Je laatste twee trainingen voelden zwaarder dan normaal: RPE ${laatsteTwee.map((g) => `${g.rpe} tegen ${g.normaal}`).join(" en ")}.`.replace(/(\d)\.(\d)/g, "$1,$2"),
    });
  }

  /* -------------------------------- events ------------------------------ */

  const soon = events.filter((e) => e.daysUntil >= 0 && e.daysUntil <= t.eventWithinDays);
  if (soon.length > 0) {
    const next = soon.sort((a, b) => a.daysUntil - b.daysUntil)[0];
    signals.push({
      code: "evenement_nadert",
      severity: "gemiddeld",
      reason: `${next.name} is over ${next.daysUntil} dagen — tijd om af te bouwen.`,
    });
  }

  return signals;
}

/**
 * Applies the cooldown and decides whether to actually consult the coach.
 *
 * Without this, a genuinely low TSB would trigger every single day for a week —
 * which is exactly the churn we're trying to avoid. Re-firing is only allowed
 * once the cooldown has passed, or immediately when a *different* signal
 * appears (something new happened, so it's worth saying something).
 */
function shouldConsult({ signals, lastRunAt, lastReason, cooldownDays = 3, now = new Date() }) {
  if (signals.length === 0) return { consult: false, reason: null };

  const codes = signals.map((s) => s.code).sort().join(",");

  if (lastRunAt) {
    const daysSince = (now - new Date(lastRunAt)) / 86400000;
    const sameAsLastTime = lastReason === codes;
    if (daysSince < cooldownDays && sameAsLastTime) {
      return {
        consult: false,
        reason: null,
        skipped: `zelfde signaal als ${Math.floor(daysSince)} dag(en) geleden, binnen de wachttijd van ${cooldownDays} dagen`,
      };
    }
  }

  // Lead with the most serious finding, but mention everything.
  const ordered = [...signals].sort((a, b) => (a.severity === "hoog" ? -1 : 1));
  return {
    consult: true,
    code: codes,
    reason: ordered.map((s) => s.reason).join(" "),
    signals: ordered,
  };
}

/**
 * True when the configured weekly slot has come round and this week's run
 * hasn't happened yet. Compares by date rather than by elapsed hours so a
 * server restart can't cause a second run in the same week.
 */
function isWeeklySlotDue({ weekday, hour, lastRunAt, now = new Date(), weekdayNameForDate }) {
  const todayName = weekdayNameForDate(calc.toDateStr(now));
  if (todayName !== weekday) return false;
  if (now.getHours() < hour) return false;

  if (lastRunAt) {
    const last = new Date(lastRunAt);
    const daysSince = (now - last) / 86400000;
    if (daysSince < 6) return false; // already ran this week
  }
  return true;
}

module.exports = { detectSignals, shouldConsult, isWeeklySlotDue, DEFAULTS };
