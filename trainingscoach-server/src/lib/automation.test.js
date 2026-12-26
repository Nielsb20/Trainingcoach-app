"use strict";
/**
 * These thresholds decide when the athlete gets interrupted. Too eager and the
 * app nags after every ride; too conservative and it stays quiet through an
 * overtraining spiral. Both failure modes are tested here.
 */
const assert = require("node:assert");
const { detectSignals, shouldConsult, isWeeklySlotDue } = require("./automation");
const { weekdayNameForDate, toDateStr } = require("./calculations");

const TODAY = "2026-08-01";
const daysBefore = (n) => { const d = new Date(TODAY + "T00:00:00"); d.setDate(d.getDate() - n); return toDateStr(d); };
const loadAt = (tsb) => [{ date: TODAY, ctl: 40, atl: 40 - tsb, tsb }];

console.log("een normale week hoort NIETS te melden");
{
  const wellness = Array.from({ length: 20 }, (_, i) => ({ date: daysBefore(i), resting_hr: 48, hrv_ms: 60 }));
  const signals = detectSignals({ loadSeries: loadAt(-5), wellness, plans: [], events: [], today: TODAY });
  assert.strictEqual(signals.length, 0, `rustige week gaf toch: ${signals.map(s=>s.code)}`);
  console.log("  ok  gewone week, TSB -5, stabiel herstel -> geen signaal");
}

console.log("\nopgebouwde vermoeidheid wordt wel opgemerkt");
{
  const signals = detectSignals({ loadSeries: loadAt(-29), wellness: [], plans: [], events: [], today: TODAY });
  assert.ok(signals.some(s => s.code === "tsb_laag"));
  console.log("  ok  TSB -29 ->", signals.find(s=>s.code==="tsb_laag").reason);
}
{
  // Just below the threshold must stay quiet — no hair-trigger
  const signals = detectSignals({ loadSeries: loadAt(-24), wellness: [], plans: [], events: [], today: TODAY });
  assert.strictEqual(signals.length, 0);
  console.log("  ok  TSB -24 (net boven de grens) -> nog geen signaal");
}

console.log("\nslecht herstel telt mee in de vorm, en korte nachten geven een signaal");
{
  const vorm = { totaal: -27, training: -12, herstel: { punten: -15 } };
  const s = detectSignals({ loadSeries: loadAt(-12), vorm, wellness: [], plans: [], events: [], today: TODAY });
  assert.match(s.find((x) => x.code === "tsb_laag").reason, /-12 door training en -15 door slaap/);

  const slaap = (kort) => Array.from({ length: 20 }, (_, i) => ({ date: daysBefore(i), sleep_minutes: i < kort ? 360 : 450 }));
  const code = (kort) => detectSignals({ loadSeries: null, wellness: slaap(kort), plans: [], events: [], today: TODAY }).map((x) => x.code);
  assert.deepStrictEqual(code(2), [], "twee korte nachten is nog geen patroon");
  assert.deepStrictEqual(code(3), ["slaap_kort"]);
  console.log("  ok  -12 training en -15 herstel -> signaal; drie korte nachten -> signaal");
}

console.log("\nherstel wordt tegen je eigen basislijn gemeten");
{
  // Baseline 48, last two days 54 -> clearly elevated
  const wellness = [
    { date: daysBefore(0), resting_hr: 54, hrv_ms: 60 },
    { date: daysBefore(1), resting_hr: 55, hrv_ms: 60 },
    ...Array.from({ length: 18 }, (_, i) => ({ date: daysBefore(i + 2), resting_hr: 48, hrv_ms: 60 })),
  ];
  const signals = detectSignals({ loadSeries: null, wellness, plans: [], events: [], today: TODAY });
  assert.ok(signals.some(s => s.code === "rusthartslag_hoog"));
  console.log("  ok  rusthartslag 54-55 vs basislijn 48 ->", signals.find(s=>s.code==="rusthartslag_hoog").reason);
}
{
  // One mildly off night is not a signal
  const wellness = [
    { date: daysBefore(0), resting_hr: 56, hrv_ms: 60 },
    ...Array.from({ length: 19 }, (_, i) => ({ date: daysBefore(i + 1), resting_hr: 48, hrv_ms: 60 })),
  ];
  const signals = detectSignals({ loadSeries: null, wellness, plans: [], events: [], today: TODAY });
  assert.deepStrictEqual(signals.filter(s => s.code.startsWith("rusthartslag")), [],
    "één licht afwijkende nacht mag geen alarm geven");
  console.log("  ok  één nacht +8 -> geen signaal (pas bij 2 dagen op rij)");
}

console.log("\néén nacht die er fors uitspringt wacht niet op de tweede");
{
  // 67 vs baseline 52: +15. Wachten op dag twee betekent dat het advies pas
  // komt als de training van vandaag al gereden is.
  const wellness = [
    { date: daysBefore(0), sleeping_hr: 67, hrv_ms: 31 },
    ...Array.from({ length: 19 }, (_, i) => ({ date: daysBefore(i + 1), sleeping_hr: 52, hrv_ms: 43 })),
  ];
  const signals = detectSignals({ loadSeries: null, wellness, plans: [], events: [], today: TODAY });
  const hr = signals.find(s => s.code === "rusthartslag_uitschieter");
  const hrv = signals.find(s => s.code === "hrv_uitschieter");
  assert.ok(hr, "nachthartslag +15 hoort meteen af te gaan");
  assert.ok(hrv, "HRV op 72% van de basislijn hoort meteen af te gaan");
  assert.match(hr.reason, /Nachthartslag/, "nachthartslag hoort ook zo genoemd te worden");
  console.log("  ok  " + hr.reason);
  console.log("  ok  " + hrv.reason);
}
{
  // Twee dagen op rij blijft één melding: niet ook nog de uitschieter erbij.
  const wellness = [
    { date: daysBefore(0), sleeping_hr: 67, hrv_ms: 31 },
    { date: daysBefore(1), sleeping_hr: 66, hrv_ms: 30 },
    ...Array.from({ length: 18 }, (_, i) => ({ date: daysBefore(i + 2), sleeping_hr: 52, hrv_ms: 43 })),
  ];
  const signals = detectSignals({ loadSeries: null, wellness, plans: [], events: [], today: TODAY });
  assert.deepStrictEqual(signals.map(s => s.code).sort(), ["hrv_laag", "rusthartslag_hoog"]);
  console.log("  ok  twee dagen op rij -> patroonmelding, niet dubbel");
}
{
  // Garmins dagwaarde zakt mee met een rustige middag, dus de nachtwaarde
  // gaat voor zodra die er is — en de melding zegt welke het was.
  const wellness = [
    { date: daysBefore(0), resting_hr: 48, sleeping_hr: 64, hrv_ms: 60 },
    ...Array.from({ length: 19 }, (_, i) => ({ date: daysBefore(i + 1), resting_hr: 48, sleeping_hr: 52, hrv_ms: 60 })),
  ];
  const signals = detectSignals({ loadSeries: null, wellness, plans: [], events: [], today: TODAY });
  const hr = signals.find(s => s.code === "rusthartslag_uitschieter");
  assert.ok(hr, "de nachtwaarde springt eruit terwijl de dagwaarde vlak blijft");
  assert.match(hr.reason, /Nachthartslag was vannacht 64 tegen een basislijn van 52/);
  console.log("  ok  " + hr.reason);
}
{
  // Zonder nachtmeting blijft de dagwaarde over, en dan heet het ook zo.
  const wellness = [
    { date: daysBefore(0), resting_hr: 62, hrv_ms: 60 },
    ...Array.from({ length: 19 }, (_, i) => ({ date: daysBefore(i + 1), resting_hr: 48, hrv_ms: 60 })),
  ];
  const signals = detectSignals({ loadSeries: null, wellness, plans: [], events: [], today: TODAY });
  const hr = signals.find(s => s.code === "rusthartslag_uitschieter");
  assert.ok(hr);
  assert.match(hr.reason, /^Rusthartslag/);
  console.log("  ok  " + hr.reason);
}
{
  const wellness = [
    { date: daysBefore(0), resting_hr: 48, hrv_ms: 50 },
    { date: daysBefore(1), resting_hr: 48, hrv_ms: 51 },
    ...Array.from({ length: 18 }, (_, i) => ({ date: daysBefore(i + 2), resting_hr: 48, hrv_ms: 62 })),
  ];
  const signals = detectSignals({ loadSeries: null, wellness, plans: [], events: [], today: TODAY });
  assert.ok(signals.some(s => s.code === "hrv_laag"));
  console.log("  ok  HRV 50-51 vs basislijn 62 -> signaal");
}

console.log("\nte lang uitgerust telt ook als signaal, maar pas na 10 dagen");
{
  const long = Array.from({ length: 10 }, (_, i) => ({ date: daysBefore(9-i), ctl: 30, atl: 5, tsb: 25 }));
  let signals = detectSignals({ loadSeries: long, wellness: [], plans: [], events: [], today: TODAY });
  assert.ok(signals.some(s => s.code === "tsb_hoog"));
  console.log("  ok  10 dagen TSB +25 -> ruimte om op te bouwen");
  signals = detectSignals({ loadSeries: long.slice(-4), wellness: [], plans: [], events: [], today: TODAY });
  assert.ok(!signals.some(s => s.code === "tsb_hoog"), "een paar rustdagen na een blok is normaal");
  console.log("  ok  4 rustdagen na een zwaar blok -> geen signaal");
}

console.log("\nde grenzen schalen mee met je fitheid");
{
  const codes = (loadSeries) => detectSignals({ loadSeries, wellness: [], plans: [], events: [], today: TODAY }).map((s) => s.code);
  const dagen = (n, d) => Array.from({ length: n }, (_, i) => ({ date: daysBefore(n - 1 - i), ...d }));
  assert.deepStrictEqual(codes(dagen(10, { ctl: 13, atl: 5, tsb: 8 })), ["tsb_hoog"], "lage fitheid en weken weinig gedaan");
  assert.deepStrictEqual(codes(dagen(10, { ctl: 40, atl: 32, tsb: 8 })), [], "bij een hoge fitheid is +8 gewoon");
  assert.deepStrictEqual(codes([{ date: TODAY, ctl: 26, atl: 46.3, tsb: -20.3 }]), ["tsb_laag"], "ineens drie keer zoveel");
  assert.deepStrictEqual(codes([{ date: TODAY, ctl: 13, atl: 25, tsb: -12 }]), [], "een gewone trainingsweek is geen alarm");
  console.log("  ok  signalen passen bij je niveau");
}

console.log("\ngemiste sessies en naderende evenementen");
{
  const plans = [
    { date: daysBefore(2), status: "overgeslagen" },
    { date: daysBefore(4), status: "overgeslagen" },
    { date: daysBefore(30), status: "overgeslagen" }, // te oud, telt niet mee
  ];
  const signals = detectSignals({ loadSeries: null, wellness: [], plans, events: [], today: TODAY });
  const missed = signals.find(s => s.code === "gemiste_sessies");
  assert.ok(missed && missed.reason.includes("2 geplande"), "alleen de laatste week telt");
  console.log("  ok  2 gemiste sessies deze week ->", missed.reason);
}
{
  const events = [{ name: "Rondje IJsselmeer", date: "2026-08-10", daysUntil: 9 }];
  const signals = detectSignals({ loadSeries: null, wellness: [], plans: [], events, today: TODAY });
  assert.ok(signals.some(s => s.code === "evenement_nadert"));
  console.log("  ok  evenement over 9 dagen ->", signals.find(s=>s.code==="evenement_nadert").reason);
}

console.log("\nwachttijd voorkomt dagelijks dezelfde melding");
{
  const signals = [{ code: "tsb_laag", severity: "hoog", reason: "TSB is -29." }];
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);

  let r = shouldConsult({ signals, lastRunAt: yesterday.toISOString(), lastReason: "tsb_laag", cooldownDays: 3 });
  assert.strictEqual(r.consult, false, "zelfde signaal binnen de wachttijd -> niet opnieuw vragen");
  console.log("  ok  zelfde signaal, 1 dag later ->", r.skipped);

  const longAgo = new Date(); longAgo.setDate(longAgo.getDate() - 5);
  r = shouldConsult({ signals, lastRunAt: longAgo.toISOString(), lastReason: "tsb_laag", cooldownDays: 3 });
  assert.strictEqual(r.consult, true, "na de wachttijd mag het weer");
  console.log("  ok  zelfde signaal, 5 dagen later -> wel opnieuw vragen");

  r = shouldConsult({ signals, lastRunAt: yesterday.toISOString(), lastReason: "gemiste_sessies", cooldownDays: 3 });
  assert.strictEqual(r.consult, true, "een ander signaal is nieuw nieuws");
  console.log("  ok  ander signaal binnen wachttijd -> wel vragen (er is iets nieuws)");

  r = shouldConsult({ signals: [], lastRunAt: null, cooldownDays: 3 });
  assert.strictEqual(r.consult, false);
  console.log("  ok  geen signalen -> niets doen");
}

console.log("\nernstigste bevinding komt vooraan te staan");
{
  const signals = [
    { code: "evenement_nadert", severity: "gemiddeld", reason: "Evenement nadert." },
    { code: "tsb_laag", severity: "hoog", reason: "TSB is -29." },
  ];
  const r = shouldConsult({ signals, lastRunAt: null, cooldownDays: 3 });
  assert.ok(r.reason.startsWith("TSB is -29"), "hoge ernst eerst");
  console.log("  ok  \"" + r.reason + "\"");
}

console.log("\nwekelijkse afspraak draait één keer per week");
{
  const sunday = new Date("2026-08-02T20:00:00"); // een zondag
  assert.strictEqual(weekdayNameForDate("2026-08-02"), "Zondag");

  let due = isWeeklySlotDue({ weekday: "Zondag", hour: 19, lastRunAt: null, now: sunday, weekdayNameForDate });
  assert.strictEqual(due, true);
  console.log("  ok  zondag 20:00, ingesteld op 19:00 -> nu draaien");

  due = isWeeklySlotDue({ weekday: "Zondag", hour: 19, lastRunAt: null, now: new Date("2026-08-02T15:00:00"), weekdayNameForDate });
  assert.strictEqual(due, false);
  console.log("  ok  zondag 15:00 -> nog te vroeg");

  due = isWeeklySlotDue({ weekday: "Zondag", hour: 19, lastRunAt: "2026-08-02T19:05:00", now: new Date("2026-08-02T21:00:00"), weekdayNameForDate });
  assert.strictEqual(due, false, "een herstart van de server mag geen tweede run geven");
  console.log("  ok  al gedraaid vanavond -> niet nog een keer");

  due = isWeeklySlotDue({ weekday: "Zondag", hour: 19, lastRunAt: null, now: new Date("2026-08-03T20:00:00"), weekdayNameForDate });
  assert.strictEqual(due, false);
  console.log("  ok  maandag -> niet de ingestelde dag");
}

console.log("\nAlle automatiseringstests geslaagd.");
