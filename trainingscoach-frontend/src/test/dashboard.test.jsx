import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, act, within } from "@testing-library/react";

import TodayTab from "../components/TodayTab";
import * as api from "../api/client";
import { slaapOverzicht } from "../lib/recovery";
import { adviesPunten, eersteZinnen, weekVergelijking } from "../lib/adviesPunten";
import {
  afstandVan, dagenRust, krachtNaam, krachtVergelijking, laatsteTraining, langsteSinds, perSport, routePunten, wanneer, weekritme,
} from "../lib/dashboard";

const NU = "2026-12-24"; // donderdag
const rit = (id, date, km, min = 60) => ({ id, date, type: "Fietsen", distance_km: km, duration_min: min });

beforeEach(() => vi.useFakeTimers({ now: new Date(NU + "T10:00:00"), toFake: ["Date"] }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("De getallen op de startpagina", () => {
  it("legt een krachttraining naast de vorige keer per oefening", () => {
    const oef = (name, ...sets) => ({ name, sets: sets.map(([weight, reps]) => ({ weight, reps })) });
    const nu = { id: "n", date: "2026-12-23", exercises: [oef("Row", [40, 8]), oef("Dip", [0, 9]), oef("Curl", [10, 8]), oef("Squat", [60, 5], [62.5, 5]), oef("Press", [20, 8])] };
    const oud = { id: "o", date: "2026-12-10", exercises: [oef("squat ", [60, 8]), oef("Row", [40, 8]), oef("Dip", [0, 12])] };
    const ouder = { id: "p", date: "2026-12-01", exercises: [oef("Squat", [100, 1]), oef("Press", [25, 8])] };
    expect(krachtVergelijking(nu, [nu, ouder, oud]).map((o) => [o.naam, o.verschil, o.eenheid])).toEqual([
      ["Squat", 2.5, "kg"], ["Dip", -3, "herh."], ["Press", -5, "kg"], ["Curl", null, "herh."], ["Row", 0, "herh."],
    ]);
  });

  it("neemt als laatste training ook kracht", () => {
    expect(laatsteTraining([rit("a", "2026-12-20", 10)], [{ id: "k", date: "2026-12-23" }])).toMatchObject({ sport: "Kracht", date: "2026-12-23" });
    expect(laatsteTraining([], [])).toBeNull();
    expect(["Dinsdag", "Dag A", "Krachttraining", null].map(krachtNaam)).toEqual(["Kracht", "Kracht: Dag A", "Krachttraining", "Kracht"]);
  });

  it("noemt een rit alleen de langste als er geschiedenis is om dat te zeggen", () => {
    const laatste = rit("z", "2026-12-20", 33.7);
    expect(langsteSinds([laatste], laatste)).toBeNull();
    expect(langsteSinds([laatste, rit("a", "2026-12-10", 60)], laatste)).toBe(10);
    expect(langsteSinds([laatste, rit("a", "2026-09-01", 60), rit("b", "2026-12-10", 20)], laatste)).toBe(110);
  });

  it("vergelijkt de laatste zeven dagen met een gewone week", () => {
    const reeks = (nu) => Array.from({ length: 40 }, (_, i) => ({ tss: i >= 33 ? nu : 10 }));
    expect(weekVergelijking(reeks(20))).toContain("zwaarder dan");
    expect(weekVergelijking(reeks(10))).toContain("even zwaar");
    expect(weekVergelijking(reeks(2))).toContain("lichter dan");
    expect(weekVergelijking(reeks(2).slice(-20))).toBeNull();
  });

  it("telt kracht zonder tijd te verzinnen", () => {
    expect(perSport([rit("a", "2026-12-20", 30), rit("oud", "2026-11-01", 30), { date: "2026-12-19", type: "Wandelen", duration_min: 30 }], [{ date: "2026-12-17" }], NU)).toEqual([
      { sport: "Fietsen", aantal: 1, minuten: 60, km: 30 },
      { sport: "Kracht", aantal: 1, zonderTijd: 1, minuten: null, kg: 0 },
      { sport: "Wandelen", aantal: 1, minuten: 30, km: 0 },
    ]);
    expect(perSport([], [{ date: NU, durationMin: 50, exercises: [{ sets: [{ weight: 40, reps: 10 }, { weight: null, reps: 8 }] }] }, { date: NU, durationMin: 40 }, { date: NU }], NU))
      .toEqual([{ sport: "Kracht", aantal: 3, zonderTijd: 1, minuten: 90, kg: 400 }]);
  });

  it("haalt de afstand uit het doel van een evenement", () => {
    expect(afstandVan({ name: "Veluwerit", target: "235 km uitrijden" })).toBe(235);
    expect(afstandVan({ name: "Elfstedentocht 200 km", target: null })).toBe(200);
    expect(afstandVan({ name: "10 kmh harder", target: "" })).toBeNull();
    expect(afstandVan(undefined)).toBeNull();
  });

  it("zegt wanneer iets was", () => {
    expect([wanneer(NU, NU), wanneer("2026-12-23", NU), wanneer("2026-12-20", NU), wanneer("2026-12-03", NU)])
      .toEqual(["vandaag", "gisteren", "op zondag", "op 3 december"]);
    expect(dagenRust([rit("a", "2026-12-20", 1)], [{ date: "2026-12-22" }], NU)).toBe(2);
  });

  it("zet een afgevinkte training niet twee keer in de week", () => {
    const plan = (id, date, extra) => ({ id, date, type: "Zone 2", status: "gepland", discipline: "cardio", ...extra });
    const week = weekritme(
      [plan("p1", "2026-12-21", { status: "gedaan" }), plan("p2", "2026-12-22", { type: "Kracht", discipline: "kracht" }), plan("p3", "2026-12-23", { status: "voorgesteld" })],
      [rit("a", "2026-12-21", 30), rit("los", "2026-12-23", 12.5, 30)],
      [{ id: "w", date: "2026-12-22", dayName: "Dag A" }],
      NU
    );
    expect(week[0].sessies.map((s) => s.id)).toEqual(["p1"]);
    expect(week[1].sessies).toMatchObject([{ id: "p2", status: "gedaan" }]);
    expect(week[2].sessies).toMatchObject([{ id: "los", gepland: false, uitleg: "12,5 km · 0u30" }]);
  });

  it("leest een route van Strava en houdt het noorden boven", () => {
    // Het voorbeeld uit de beschrijving van het formaat: 38.5,-120.2 / 40.7,-120.95 / 43.252,-126.453
    const p = routePunten("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    expect(p).toHaveLength(3);
    expect(p[2][1]).toBeLessThan(p[0][1]);
    expect(p[2][0]).toBeLessThan(p[0][0]);
    expect(Math.min(...p.flat())).toBeGreaterThanOrEqual(5.9);
    expect(routePunten(null)).toBeNull();
  });
});

describe("De startpagina", () => {
  const toon = async ({ plans = [], nachten = [], ...props } = {}) => {
    vi.spyOn(api, "getPlannedRange").mockResolvedValue({ plans });
    vi.spyOn(api, "getWellnessLogs").mockResolvedValue(nachten);
    vi.spyOn(api, "getVormVooruit").mockResolvedValue(null);
    vi.spyOn(api, "getStravaStatus").mockResolvedValue({ connected: true });
    vi.spyOn(api, "getCardioProfile").mockResolvedValue({ profile: null, route: null });
    const fn = { onNavigate: vi.fn(), onStartStrength: vi.fn(), onStartTrainer: vi.fn(), onOpenSession: vi.fn(), onOpenKracht: vi.fn(), onStravaImported: vi.fn() };
    await act(async () => {
      render(<TodayTab schema={{ profile: { ftp: 250 } }} cardioLogs={[]} workoutLogs={[]} events={[]} coachHistory={[]} {...fn} {...props} />);
    });
    return fn;
  };

  it("werkt zonder enige gegevens", async () => {
    await toon();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Vandaag rust.");
    expect(screen.getByText("Nog geen trainingen.")).toBeInTheDocument();
  });

  it("rekent vorm uit training en herstel samen", async () => {
    const dag = (n) => new Date(Date.parse(NU) - n * 864e5).toISOString().slice(0, 10);
    const nachten = Array.from({ length: 20 }, (_, i) => ({ date: dag(i), sleepMinutes: i ? 440 + (i % 3) * 10 : 320 }));
    const workoutLogs = [{ id: "w", date: dag(1), dayName: "Dag A", rpe: 7, durationMin: 60, exercises: [] }];
    await toon({ nachten, workoutLogs });
    const tegel = screen.getByRole("button", { name: /^Vorm / });
    // De drie vakjes tellen op tot het grote getal.
    const [totaal, fit, moe, herstel] = tegel.textContent.replace(/−/g, "-").match(/^Vorm.*?([+-]?\d+)zwaarfris(\d+)fitheid(-\d+)vermoeid(-\d+)herstel/).slice(1).map(Number);
    expect(fit + moe + herstel).toBe(totaal);
    expect(tegel).toHaveTextContent(/Herstel: slaap −\d+\. ?Je laatste training was gisteren\./);
  });

  it("start de training van vandaag", async () => {
    const plan = { id: "p", date: NU, type: "Fietsen", description: "3x10", status: "gepland", discipline: "cardio", structuur: [{}] };
    const kracht = { id: "k", date: NU, type: "Dag A", status: "gepland", discipline: "kracht", krachtDoelen: [{ naam: "Squat", gewichtKg: 72.5 }] };
    const fn = await toon({ plans: [plan, kracht] });
    fireEvent.click(screen.getByRole("button", { name: "Start op de trainer" }));
    expect(fn.onStartTrainer).toHaveBeenCalledWith(plan);
    expect(screen.getByText("Squat 72,5 kg")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start training" }));
    expect(fn.onStartStrength).toHaveBeenCalled();
  });

  it("viert de langste rit, opent hem, en ververst Strava", async () => {
    const fn = await toon({ cardioLogs: [{ ...rit("z", "2026-12-20", 33.7, 84), avg_power: 150 }, rit("a", "2026-09-01", 20)] });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("33,7 km op zondag");
    fireEvent.click(screen.getByRole("button", { name: /Laatste training, Fietsen/ }));
    expect(fn.onOpenSession).toHaveBeenCalledWith("z");
    vi.spyOn(api, "syncStrava").mockResolvedValue({ imported: 2, failed: 0 });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Verversen" })); });
    expect(fn.onStravaImported).toHaveBeenCalled();
    expect(screen.getByText(/2 nieuwe trainingen/)).toBeInTheDocument();
  });

  it("toont en opent een krachttraining als dat de laatste was", async () => {
    const fn = await toon({
      cardioLogs: [rit("a", "2026-12-20", 20)],
      workoutLogs: [{ id: "k", date: "2026-12-23", dayName: "Dinsdag", durationMin: 32, rpe: 6, exercises: [{ name: "Squat", sets: [{ weight: 40, reps: 10 }, { weight: 42.5, reps: 8 }] }] }],
    });
    const tegel = screen.getByRole("button", { name: /Laatste training, Kracht/ });
    expect(screen.getByRole("region", { name: "Laatst: kracht" })).toHaveTextContent("Squat42,5 kg × 8eerste keer");
    expect(screen.getByRole("region", { name: "Laatst: kracht" })).toHaveTextContent(/0u322\s+sets · 740\s+kg\s+getild · RPE\s+6/);
    fireEvent.click(tegel);
    expect(fn.onOpenKracht).toHaveBeenCalledWith("k");
    fireEvent.click(screen.getByRole("button", { name: "Laatst: kracht" }));
    expect(fn.onNavigate).toHaveBeenCalledWith("voortgang", "kracht");
  });

  it("opent vanuit de week de analyse, en via de titel de planning", async () => {
    const plan = (id, date, extra) => ({ id, date, type: "Zone 2", status: "gepland", discipline: "cardio", ...extra });
    const fn = await toon({
      plans: [plan("p", "2026-12-22", { status: "gedaan", completedCardioLogId: "a", description: "rustig" }), plan("q", "2026-12-25", { type: "Tempo" })],
      cardioLogs: [rit("a", "2026-12-22", 20), { ...rit("w", "2026-12-22", 3), type: "Wandelen" }],
      workoutLogs: [{ id: "k", date: "2026-12-23", dayName: "Dinsdag", exercises: [] }],
    });
    const week = within(screen.getByRole("region", { name: "Ritme van deze week" }));
    fireEvent.click(week.getByRole("button", { name: /^Zone 2/ }));
    fireEvent.click(week.getByRole("button", { name: /^Wandelen/ }));
    expect(fn.onOpenSession.mock.calls).toEqual([["a"], ["w"]]);
    fireEvent.click(week.getByRole("button", { name: /^Kracht/ }));
    expect(fn.onOpenKracht).toHaveBeenCalledWith("k");
    expect(fn.onNavigate).not.toHaveBeenCalled();
    fireEvent.click(week.getByRole("button", { name: /^Tempo/ }));
    fireEvent.click(week.getByRole("button", { name: "Ritme van deze week" }));
    expect(fn.onNavigate.mock.calls).toEqual([["planning"], ["planning"]]);
  });

  it("legt de nacht naast een normale nacht", async () => {
    const nachten = Array.from({ length: 12 }, (_, i) => ({
      date: `2026-12-${13 + i}`, sleepMinutes: i === 11 ? 494 : 450, sleepScore: i === 11 ? 97 : 82, sleepingHr: i === 11 ? 50 : i < 5 ? 55 : 54, ...(i === 11 && { deepSleepMin: 80, remSleepMin: 100, lightSleepMin: 314 }),
    }));
    expect(slaapOverzicht(nachten)).toMatchObject({ minuten: 494, normaal: 450, fasen: [{ naam: "diep" }, { naam: "licht" }, { naam: "REM" }] });
    expect(slaapOverzicht(nachten.slice(0, 3))).toMatchObject({ normaal: null, fasen: [] });
    const fn = await toon({ nachten });
    const tegel = screen.getByRole("button", { name: /^Slaap: 8u14, normaal 7u30/ });
    expect(tegel).toHaveTextContent("0u44 langer dan je normaal slaapt");
    expect(tegel).toHaveTextContent("97slaapscore+15, normaal 82");
    // Gemiddeld 54,45. Via 54,5 afronden gaf hier 55, terwijl Herstel 54 zei.
    expect(tegel).toHaveTextContent("50nachthartslag−4, normaal 54");
    fireEvent.click(tegel);
    expect(fn.onNavigate).toHaveBeenCalledWith("voortgang", "herstel");
  });

  it("noemt de vorm voorlopig zolang vannacht ontbreekt, en haalt die nacht zelf op", async () => {
    const dag = (n) => new Date(Date.parse(NU) - n * 864e5).toISOString().slice(0, 10);
    const nachten = Array.from({ length: 20 }, (_, i) => ({ date: dag(i), sleepMinutes: 440 + (i % 3) * 10 }));
    const workoutLogs = [{ id: "w", date: dag(1), dayName: "Dag A", rpe: 7, durationMin: 60, exercises: [] }];
    const status = { actief: true, bezig: false, wacht: false, klaarAt: 1, gelukt: true, melding: "" };
    vi.spyOn(api, "getGarmin").mockResolvedValue(status);
    const haal = vi.spyOn(api, "haalGarminOp").mockResolvedValue({ ...status, wacht: true });
    haal.mockClear();
    await toon({ nachten: nachten.slice(1), workoutLogs });
    const tegel = screen.getByRole("button", { name: /^Vorm / });
    expect(tegel).toHaveTextContent("voorlopig");
    expect(tegel).toHaveTextContent("Vannacht is nog niet binnen. Herstel van gisteren: slaap");
    expect(haal.mock.calls).toEqual([[{ nacht: true }]]);
    expect(screen.getByText(/Garmin begint binnen een minuut/)).toBeInTheDocument();
    cleanup();
    haal.mockClear();
    await toon({ nachten, workoutLogs });
    expect(screen.getByRole("button", { name: /^Vorm / })).not.toHaveTextContent("voorlopig");
    expect(haal).not.toHaveBeenCalled();
  });

  it("ververst Strava en Garmin met één knop", async () => {
    const status = { actief: true, bezig: false, wacht: false, klaarAt: 1, gelukt: true, melding: "" };
    vi.spyOn(api, "getGarmin").mockResolvedValue(status);
    const garmin = vi.spyOn(api, "haalGarminOp").mockResolvedValue({ ...status, wacht: true });
    const strava = vi.spyOn(api, "syncStrava").mockResolvedValue({ imported: 1, failed: 0 });
    strava.mockClear();
    await toon();
    expect(screen.queryByText(/bijgewerkt/)).toBeNull();
    const knop = screen.getByRole("button", { name: "Verversen" });
    await act(async () => { fireEvent.click(knop); });
    expect(screen.getByText(/1 nieuwe training\. Garmin begint binnen een minuut/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(knop); });
    expect([strava.mock.calls.length, garmin.mock.calls.length]).toEqual([2, 1]);
  });

  it("telt trainingen per sport over de gekozen periode en onthoudt die", async () => {
    const cardioLogs = [rit("a", "2026-12-23", 16), rit("b", "2026-12-10", 40)];
    await toon({ cardioLogs });
    const tegel = screen.getByRole("region", { name: "Trainingen per sport" });
    expect(tegel).toHaveTextContent("2trainingen");
    fireEvent.change(screen.getByRole("combobox", { name: "Periode" }), { target: { value: "7" } });
    expect(tegel).toHaveTextContent("1training");
    expect(tegel).toHaveTextContent("Fietsen1×1u00 · 16,0 km");
    expect(localStorage.getItem("tc-sport-periode")).toBe("7");
    localStorage.removeItem("tc-sport-periode");
  });

  it("opent de trainingen van een sport in een pop-up, en vandaar de analyse", async () => {
    const kracht = { id: "k", date: "2026-12-22", durationMin: 32, rpe: 5, exercises: [{ name: "Squat", sets: [{ weight: 50, reps: 6 }] }] };
    const fn = await toon({ cardioLogs: [rit("a", "2026-12-23", 16), rit("oud", "2026-10-01", 40)], workoutLogs: [kracht] });
    const tegel = screen.getByRole("region", { name: "Trainingen per sport" });
    fireEvent.click(within(tegel).getByRole("button", { name: /^Fietsen/ }));
    const popup = screen.getByRole("dialog", { name: "Fietsen" });
    expect(within(popup).getAllByTitle("Bekijk de analyse")).toHaveLength(1);
    fireEvent.click(within(popup).getByTitle("Bekijk de analyse"));
    expect(fn.onOpenSession).toHaveBeenCalledWith("a");
    fireEvent.click(within(popup).getByRole("button", { name: "Alles" }));
    fireEvent.click(within(popup).getAllByTitle("Bekijk de analyse")[1]);
    expect(fn.onOpenKracht).toHaveBeenCalledWith("k");
    fireEvent.keyDown(popup, { key: "Escape" });
    fireEvent.click(tegel.querySelectorAll(".tc-ring-deel")[1]);
    expect(screen.getByRole("dialog", { name: "Kracht" })).toHaveTextContent("Getild300kg");
  });
});

describe("Advies op de startpagina", () => {
  const ids = (x) => adviesPunten({ vandaag: NU, ...x }).map((p) => p.id);
  const normaal = { datum: NU, signalen: [] };
  const amstel = { name: "Amstel", date: "2027-04-17", type: "Wielerevenement", target: "200 km" };

  it("zet je lijf voorop en geeft hooguit drie punten", () => {
    const slecht = { datum: NU, signalen: [{ label: "HRV", waarde: "30", eenheid: "ms" }] };
    const alles = {
      vooruit: { teVeel: { van: "2026-12-28" } }, evenement: amstel, krachtInSchema: true, workoutLogs: [{ date: "2026-12-10" }],
    };
    expect(ids({ herstel: slecht, ...alles })).toEqual(["herstel", "planning", "kracht"]);
    expect(adviesPunten({ vandaag: NU, herstel: slecht })[0].tekst).toContain("(HRV 30 ms)");
    expect(ids({ herstel: slecht, pauze: {}, ...alles })).toEqual(["herstel"]);
    expect(ids({ herstel: { ...normaal, datum: "2026-12-20" } })).toEqual([]);
  });

  it("telt kracht die je later in de week deed niet als gemist", () => {
    const over = (date, discipline) => ({ date, discipline, status: "overgeslagen" });
    const plans = [over("2026-12-22", "kracht"), over("2026-12-23", "cardio")];
    expect(ids({ plans })).toEqual(["gemist"]);
    expect(ids({ plans, workoutLogs: [{ date: NU }] })).toEqual([]);
  });

  it("legt je langste rit naast je doel, alleen als die sport klopt", () => {
    const cardioLogs = [rit("a", "2026-12-20", 12.3)];
    expect(adviesPunten({ vandaag: NU, evenement: amstel, cardioLogs })[0].tekst).toContain("12,3 van de 200 km");
    expect(ids({ evenement: amstel, cardioLogs: [rit("a", "2026-12-20", 150)] })).toEqual([]);
    expect(ids({ evenement: { ...amstel, type: "Anders" }, cardioLogs })).toEqual([]);
  });

  it("kort het antwoord van de coach in op een zinsgrens", () => {
    expect(eersteZinnen("Rustig in z1. en z2. Dan verder! Klaar.")).toBe("Rustig in z1. en z2. Dan verder!");
    expect(eersteZinnen(null)).toBe("");
  });
});
