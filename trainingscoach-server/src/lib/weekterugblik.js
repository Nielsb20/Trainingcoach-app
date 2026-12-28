"use strict";

/**
 * weekterugblik.js — één week op een rij: wat er gepland stond, wat je deed,
 * wat het opleverde en wat er daarna komt.
 */
const { db } = require("../db/db");
const calc = require("./calculations");
const { vormOp } = require("./vorm");
const { maandagVan, huidigBlokplan } = require("./blokplan");
const { inPauze, allePauzes } = require("./pauze");
const { gevoelPerRit, DUIDELIJK } = require("./gevoel");
const { bewaardOordeel } = require("./sessieOordeel");
const { plusDagen } = require("./vormVooruit");

const oordeelId = (van) => `week-${van}`;
const som = (rijen, veld) => rijen.reduce((s, r) => s + (r[veld] || 0), 0);
const gemiddeld = (rijen) => (rijen.length ? Math.round(rijen.reduce((s, v) => s + v, 0) / rijen.length) : null);

/** Beste geschatte maximum per oefening tussen twee datums. */
function besteMaxima(van, tot) {
  const beste = {};
  db.prepare(
    `SELECT e.name, s.weight, s.reps FROM workout_logs w
     JOIN workout_log_exercises e ON e.workout_log_id = w.id
     JOIN workout_log_sets s ON s.exercise_id = e.id
     WHERE w.date >= ? AND w.date <= ?`
  ).all(van, tot).forEach((s) => {
    const max = calc.estimateOneRepMax(s.weight, s.reps);
    if (max && (!beste[s.name] || max > beste[s.name])) beste[s.name] = max;
  });
  return beste;
}

function weekterugblik(datum = calc.todayStr()) {
  // Pas hier geladen: planned.js laadt anders in een kring.
  const { refreshCompletions } = require("../routes/planned");
  refreshCompletions();

  const vandaag = calc.todayStr();
  const van = maandagVan(datum);
  const tot = plusDagen(van, 6);
  const eind = tot < vandaag ? tot : vandaag;

  const cardio = db.prepare("SELECT * FROM cardio_logs WHERE date >= ? AND date <= ? ORDER BY date").all(van, tot);
  const kracht = db.prepare("SELECT * FROM workout_logs WHERE date >= ? AND date <= ? ORDER BY date").all(van, tot);
  const plannen = db.prepare(
    "SELECT * FROM planned_sessions WHERE date >= ? AND date <= ? AND status IN ('gepland','gedaan','overgeslagen') ORDER BY date"
  ).all(van, tot);

  const gevoel = gevoelPerRit();
  const gedaanVan = (id) => {
    const rit = cardio.find((c) => c.id === id);
    if (rit) return { duurMin: Math.round(rit.duration_min || 0) || null, rpe: rit.rpe, vermogen: rit.avg_power, hartslag: rit.avg_hr };
    const training = kracht.find((k) => k.id === id);
    return training ? { duurMin: training.duration_min, rpe: training.rpe } : null;
  };
  const gekoppeld = new Set(plannen.map((p) => p.completed_cardio_log_id).filter(Boolean));
  const sessies = [
    ...plannen.map((p) => ({
      datum: p.date, discipline: p.discipline || "cardio", type: p.type,
      id: p.completed_cardio_log_id || null,
      status: p.status !== "gedaan" && inPauze(p.date) ? "pauze" : p.status,
      gedaan: gedaanVan(p.completed_cardio_log_id),
    })),
    ...cardio.filter((c) => !gekoppeld.has(c.id)).map((c) => ({ datum: c.date, discipline: "cardio", type: c.type, id: c.id, status: "extra", gedaan: gedaanVan(c.id) })),
    ...kracht.filter((k) => !gekoppeld.has(k.id)).map((k) => ({ datum: k.date, discipline: "kracht", type: k.day_name || "Kracht", id: k.id, status: "extra", gedaan: gedaanVan(k.id) })),
  ].sort((a, b) => (a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : 0));
  const tel = (status) => sessies.filter((s) => s.status === status).length;

  const vorm = van <= vandaag ? vormOp(eind) : null;
  const reeks = vorm?.reeks || [];
  const punten = (a, b) => som(reeks.filter((d) => d.date >= a && d.date <= b), "tss");
  const stand = (d) => reeks.find((x) => x.date === d);
  const voor = stand(plusDagen(van, -1));

  // Je gewone week: het gemiddelde van de vier weken ervoor, zoals overal in de app.
  // Zonder training in die weken valt er niets te vergelijken.
  const [van4, tot4] = [plusDagen(van, -28), plusDagen(van, -1)];
  const perWeek = (totaal) => Math.round(totaal / 4) || null;
  const minutenIn = (tabel) => db.prepare(`SELECT COALESCE(SUM(duration_min), 0) AS m FROM ${tabel} WHERE date >= ? AND date <= ?`).get(van4, tot4).m;

  const slaapVan = (a, b) => db.prepare("SELECT sleep_minutes FROM wellness_logs WHERE date >= ? AND date <= ? AND sleep_minutes IS NOT NULL").all(a, b).map((r) => r.sleep_minutes);

  const nu = besteMaxima(van, tot);
  const eerder = besteMaxima(plusDagen(van, -56), plusDagen(van, -1));
  const krachtRecords = Object.keys(nu)
    .filter((naam) => eerder[naam] && nu[naam] > eerder[naam] * 1.005)
    .map((naam) => ({ naam, nu: Math.round(nu[naam] * 10) / 10, eerder: Math.round(eerder[naam] * 10) / 10 }))
    .sort((a, b) => b.nu / b.eerder - a.nu / a.eerder);

  const volgende = plusDagen(van, 7);
  const blokweken = huidigBlokplan(db)?.weken || [];
  const blokVan = (maandag) => {
    const w = blokweken.find((x) => x.weekVan === maandag);
    return w ? { fase: w.fase, focus: w.focus } : null;
  };

  return {
    van, tot, lopend: van <= vandaag && vandaag <= tot,
    pauzes: allePauzes().filter((p) => p.van <= tot && p.tot >= van),
    blok: blokVan(van),
    aantallen: { gedaan: tel("gedaan"), overgeslagen: tel("overgeslagen"), open: tel("gepland"), extra: tel("extra"), pauze: tel("pauze") },
    sessies,
    minuten: { cardio: Math.round(som(cardio, "duration_min")), kracht: som(kracht, "duration_min"), normaal: perWeek(minutenIn("cardio_logs") + minutenIn("workout_logs")) },
    punten: vorm ? { week: punten(van, tot), waarvanActiefOverdag: som(reeks.filter((d) => d.date >= van && d.date <= tot), "actief"), vorigeWeek: punten(plusDagen(van, -7), plusDagen(van, -1)), normaal: perWeek(punten(van4, tot4)) } : null,
    fitheid: vorm ? { begin: voor?.ctl ?? null, eind: vorm.ctl } : null,
    vorm: vorm ? { begin: voor?.tsb ?? null, eind: vorm.training } : null,
    slaap: { gemiddeld: gemiddeld(slaapVan(van, tot)), normaal: gemiddeld(slaapVan(plusDagen(van, -28), plusDagen(van, -1))) },
    krachtRecords,
    voeldeZwaarder: cardio.map((c) => gevoel.get(c.id)).filter((g) => g?.verschil >= DUIDELIJK)
      .map(({ date, type, rpe, normaal }) => ({ datum: date, type, rpe, normaal })),
    volgendeWeek: {
      van: volgende,
      blok: blokVan(volgende),
      sessies: db.prepare("SELECT date, type, discipline, description FROM planned_sessions WHERE status = 'gepland' AND date >= ? AND date <= ? ORDER BY date")
        .all(volgende, plusDagen(volgende, 6)).filter((p) => !inPauze(p.date))
        .map((p) => ({ datum: p.date, discipline: p.discipline || "cardio", type: p.type, invulling: p.description })),
    },
    oordeel: bewaardOordeel(oordeelId(van)),
  };
}

module.exports = { weekterugblik, oordeelId };
