"use strict";
/** Eén vorm uit fietsen, kracht en herstel. */
const assert = require("node:assert");
const calc = require("./calculations");

const VANDAAG = "2026-03-20";
const terug = (n) => {
  const d = new Date(VANDAAG + "T00:00:00");
  d.setDate(d.getDate() - n);
  return calc.toDateStr(d);
};

// Kracht in punten
assert.deepStrictEqual(calc.computeStrengthLoad({ rpe: 7, durationMin: 60 }), { punten: 70, geschat: false });
assert.strictEqual(calc.computeStrengthLoad({ rpe: 7, duration_min: 30 }).punten, 35);
assert.strictEqual(calc.computeStrengthLoad({ durationMin: 60 }), null, "zonder RPE en zonder geschiedenis: niets verzinnen");
const drie = [5, 7, 8].map((rpe, i) => ({ date: terug(10 + i), rpe, durationMin: 40 + i * 10 }));
assert.deepStrictEqual(calc.usualStrengthSession(drie), { rpe: 7, duur: 50 });
assert.deepStrictEqual(calc.usualStrengthSession(drie.slice(1)), { rpe: null, duur: null });
assert.deepStrictEqual(calc.computeStrengthLoad({}, { rpe: 7, duur: 60 }), { punten: 70, geschat: true });

// De punten per training tellen op tot de dagen waar je vorm mee rekent.
{
  const profiel = { ftp: 200, maxHr: 185, restingHr: 50 };
  const cardioLogs = [
    { id: "a", date: "2026-12-21", type: "Fietsen", duration_min: 60, avg_power: 140 },
    { id: "b", date: "2026-12-21", type: "Wandelen", duration_min: 40, avg_hr: 105 },
    { id: "c", date: "2026-12-22", type: "Zwemmen", duration_min: 30 },
  ];
  const workoutLogs = [{ id: "d", date: "2026-12-22", rpe: 6, durationMin: 42 }, { id: "e", date: "2026-12-23", rpe: 6 }];
  const per = calc.computeSessionLoads({ cardioLogs, workoutLogs, profiel });
  assert.deepStrictEqual(per.map((x) => [x.log.id, x.methode]), [["a", "vermogen"], ["b", "hartslag (schatting)"], ["c", null], ["d", "gevoel (RPE)"], ["e", null]]);
  assert.strictEqual(per[0].punten, 49);
  assert.strictEqual(per[3].punten, 42);
  assert.strictEqual(per[2].punten, null, "niets gemeten: niets verzinnen");
  const { reeks } = calc.computeForm({ cardioLogs, workoutLogs, wellnessLogs: [], profiel, vandaag: "2026-12-23" });
  assert.strictEqual(reeks.reduce((s, d) => s + d.tss, 0), per.reduce((s, x) => s + (x.punten || 0), 0));
}

// Hartslag zonder vermogen: vanaf rust gerekend, zodat wandelen licht telt
const zones = calc.computeHrZones(185, 50);
const uur = (avg_hr, z = zones) => calc.computeSessionTSS({ type: "Wandelen", duration_min: 60, avg_hr }, null, z).tss;
assert.strictEqual(uur(105), 26);
assert.strictEqual(uur(zones[3].vanBpm), 100, "een uur op je drempel blijft 100");
assert.strictEqual(uur(45), 0);
assert.strictEqual(uur(74, calc.computeHrZones(185, null)), 25, "zonder rusthartslag: zoals het was");

// Herstel
const nachten = (extra = {}, n = 30) => Array.from({ length: n }, (_, i) => ({
  date: terug(i), sleepMinutes: 440 + (i % 5) * 10, sleepingHr: 50 + (i % 3), hrvMs: 58 + (i % 4), ...(extra[i] || {}),
}));
const effect = (rijen) => calc.computeRecoveryEffect(rijen, VANDAAG);
assert.strictEqual(effect(nachten()).punten, 0, "een gewone nacht verandert niets");
const slecht = { sleepMinutes: 300, sleepingHr: 60, hrvMs: 42 };
const een = effect(nachten({ 0: slecht })).punten;
const driemaal = effect(nachten({ 0: slecht, 1: slecht, 2: slecht })).punten;
assert.ok(een < -5 && driemaal <= een && driemaal >= -20, `${een} en ${driemaal}`);
const alleenSlaap = effect(nachten({ 0: { sleepMinutes: 300 }, 1: { sleepMinutes: 300 } }));
assert.ok(alleenSlaap.punten < 0 && alleenSlaap.onderdelen.find((o) => o.id === "hrv").punten === 0);
const goed = effect(nachten({ 0: { sleepMinutes: 600, sleepingHr: 40, hrvMs: 90 } }));
assert.ok(goed.punten > 0 && goed.punten <= 5, "goed herstel telt maar een beetje");
assert.strictEqual(effect(nachten().slice(2)), null, "een meting van eergisteren zegt niets over vandaag");
assert.strictEqual(effect(nachten({}, 6)), null, "te weinig nachten");
assert.strictEqual(effect([]), null);
// Eén extreme nacht, een week terug, mag je normaal niet verschuiven
assert.strictEqual(calc.eigenNormaal([]), null);
assert.deepStrictEqual(calc.eigenNormaal([1, 2, 3, 100]), { normaal: 2.5, spreiding: 1.4826 });
assert.strictEqual(calc.eigenNormaal([50, 50, 50]).spreiding, 0);
const uitschieter = nachten({ 0: slecht, 7: { sleepMinutes: 120, sleepingHr: 85, hrvMs: 15 } });
assert.ok(Math.abs(effect(uitschieter).punten - een) <= 1, "de slechte nacht van nu telt ongeveer even zwaar als zonder die uitschieter");
// Server- en schermvorm geven hetzelfde
const snake = nachten({ 0: slecht }).map((w) => ({ date: w.date, sleep_minutes: w.sleepMinutes, sleeping_hr: w.sleepingHr, hrv_ms: w.hrvMs }));
assert.strictEqual(effect(snake).punten, een);

// Samen
const invoer = {
  cardioLogs: [{ date: terug(5), type: "Fietsen", duration_min: 60, avg_power: 200 }],
  workoutLogs: [{ date: terug(1), rpe: 8, durationMin: 60 }],
  wellnessLogs: nachten({ 0: slecht }), profiel: { ftp: 250 }, vandaag: VANDAAG,
};
const vorm = calc.computeForm(invoer);
assert.strictEqual(vorm.totaal, Math.round((vorm.training + een) * 10) / 10);
assert.strictEqual(vorm.reeks.find((d) => d.date === terug(1)).kracht, 80);
assert.ok(vorm.training < calc.computeForm({ ...invoer, workoutLogs: [] }).training);
assert.strictEqual(calc.computeForm({ ...invoer, wellnessLogs: [] }).totaal, vorm.training, "zonder herstel blijft de belasting over");
assert.strictEqual(calc.computeForm({ ...invoer, cardioLogs: [], workoutLogs: [] }), null);
assert.strictEqual(calc.describeForm(vorm).uitHerstel, een);
assert.strictEqual(calc.describeForm(null), null);

// Waar je fitheid uit komt: de delen zijn samen precies het totaal
{
  const eenDag = calc.computeForm({
    cardioLogs: [{ date: VANDAAG, type: "Fietsen", duration_min: 126, avg_power: 200 }],
    workoutLogs: [{ date: VANDAAG, rpe: 6, durationMin: 84 }],
    dagActief: [{ datum: VANDAAG, punten: 42 }],
    wellnessLogs: [], profiel: { ftp: 200 }, vandaag: VANDAAG,
  });
  assert.strictEqual(eenDag.ctl, 8);
  assert.deepStrictEqual(eenDag.fitheidUit, { cardio: 5, kracht: 2, actiefOverdag: 1 });
  assert.deepStrictEqual(calc.describeForm(eenDag).fitheidUit, eenDag.fitheidUit);
  for (let n = 1; n <= 40; n++) {
    const v = calc.computeForm({ ...invoer, dagActief: [{ datum: terug(3), punten: n }] });
    const som = v.fitheidUit.cardio + v.fitheidUit.kracht + v.fitheidUit.actiefOverdag;
    assert.strictEqual(Math.round(som * 10) / 10, v.ctl, `de delen tellen op tot je fitheid (${n})`);
  }
}
console.log(`vorm: alles ok (training ${vorm.training}, herstel ${een}, totaal ${vorm.totaal})`);
