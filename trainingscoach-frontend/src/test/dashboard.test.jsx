import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

import TodayTab from "../components/TodayTab";
import * as api from "../api/client";
import {
  afstandVan, belastingPerDag, dagenRust, fietsweken, langsteSinds, perSport, routePunten, wanneer, weekritme,
} from "../lib/dashboard";

const NU = "2026-12-24"; // donderdag
const rit = (id, date, km, min = 60) => ({ id, date, type: "Fietsen", distance_km: km, duration_min: min });

beforeEach(() => vi.useFakeTimers({ now: new Date(NU + "T10:00:00"), toFake: ["Date"] }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("De getallen op de startpagina", () => {
  it("begint een week op maandag en telt een rit zonder afstand mee in tijd", () => {
    const w = fietsweken([rit("a", "2026-12-20", 33.7), rit("b", "2026-12-21", null, 45)], NU);
    expect(w.at(-1)).toMatchObject({ van: "2026-12-21", km: 0, minuten: 45, ritten: 1 });
    expect(w.at(-2)).toMatchObject({ van: "2026-12-14", km: 33.7 });
  });

  it("noemt een rit alleen de langste als er geschiedenis is om dat te zeggen", () => {
    const laatste = rit("z", "2026-12-20", 33.7);
    expect(langsteSinds([laatste], laatste)).toBeNull();
    expect(langsteSinds([laatste, rit("a", "2026-12-10", 60)], laatste)).toBe(10);
    expect(langsteSinds([laatste, rit("a", "2026-09-01", 60), rit("b", "2026-12-10", 20)], laatste)).toBe(110);
  });

  it("deelt het gemiddelde door zeven, ook als er dagen zonder training tussen zitten", () => {
    const reeks = Array.from({ length: 10 }, (_, i) => ({ date: `d${i}`, tss: i === 9 ? 70 : 0 }));
    expect(belastingPerDag(reeks, 4).map((d) => d.gemiddeld)).toEqual([0, 0, 0, 10]);
  });

  it("telt kracht zonder tijd te verzinnen", () => {
    expect(perSport([rit("a", "2026-12-20", 30), rit("oud", "2026-11-01", 30), { date: "2026-12-19", type: "Wandelen", duration_min: 30 }], [{ date: "2026-12-17" }], NU)).toEqual([
      { sport: "Fietsen", aantal: 1, minuten: 60 },
      { sport: "Kracht", aantal: 1, zonderTijd: 1, minuten: null },
      { sport: "Wandelen", aantal: 1, minuten: 30 },
    ]);
    expect(perSport([], [{ date: NU, durationMin: 50 }, { date: NU, durationMin: 40 }, { date: NU }], NU))
      .toEqual([{ sport: "Kracht", aantal: 3, zonderTijd: 1, minuten: 90 }]);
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
    vi.spyOn(api, "getStravaStatus").mockResolvedValue({ connected: true });
    vi.spyOn(api, "getCardioProfile").mockResolvedValue({ profile: null, route: null });
    const fn = { onNavigate: vi.fn(), onStartStrength: vi.fn(), onStartTrainer: vi.fn(), onOpenSession: vi.fn(), onStravaImported: vi.fn() };
    await act(async () => {
      render(<TodayTab schema={{ profile: { ftp: 250 } }} cardioLogs={[]} workoutLogs={[]} events={[]} coachHistory={[]} {...fn} {...props} />);
    });
    return fn;
  };

  it("werkt zonder enige gegevens", async () => {
    await toon();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Vandaag rust.");
    expect(screen.getByText("Nog geen ritten.")).toBeInTheDocument();
  });

  it("rekent vorm uit training en herstel samen", async () => {
    const dag = (n) => new Date(Date.parse(NU) - n * 864e5).toISOString().slice(0, 10);
    const nachten = Array.from({ length: 20 }, (_, i) => ({ date: dag(i), sleepMinutes: i ? 440 + (i % 3) * 10 : 320 }));
    const workoutLogs = [{ id: "w", date: dag(1), dayName: "Dag A", rpe: 7, durationMin: 60, exercises: [] }];
    await toon({ nachten, workoutLogs });
    const tegel = screen.getByRole("button", { name: /^Vorm / });
    expect(tegel).toHaveTextContent(/training −\d+, herstel −\d+/);
    expect(tegel).toHaveTextContent(/Door slaap −\d+\./);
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
    fireEvent.click(screen.getByRole("button", { name: /Laatste rit/ }));
    expect(fn.onOpenSession).toHaveBeenCalledWith("z");
    vi.spyOn(api, "syncStrava").mockResolvedValue({ imported: 2, failed: 0 });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Strava verversen" })); });
    expect(fn.onStravaImported).toHaveBeenCalled();
    expect(screen.getByText(/2 nieuw/)).toBeInTheDocument();
  });

  it("ververst Garmin als het script langskomt", async () => {
    const status = { actief: true, bezig: false, wacht: false, klaarAt: 1, gelukt: true, melding: "" };
    vi.spyOn(api, "getGarmin").mockResolvedValue(status);
    vi.spyOn(api, "haalGarminOp").mockResolvedValue({ ...status, wacht: true });
    await toon();
    expect(screen.queryByText(/Bijgewerkt uit Garmin/)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Garmin verversen" })); });
    expect(screen.getByRole("button", { name: "Garmin verversen" })).toBeDisabled();
    expect(screen.getByText(/begint binnen een minuut/)).toBeInTheDocument();
  });

  it("telt trainingen per sport over de gekozen periode en onthoudt die", async () => {
    const cardioLogs = [rit("a", "2026-12-23", 16), rit("b", "2026-12-10", 40)];
    await toon({ cardioLogs });
    const tegel = screen.getByRole("region", { name: "Trainingen per sport" });
    expect(tegel).toHaveTextContent("2trainingen");
    fireEvent.change(screen.getByRole("combobox", { name: "Periode" }), { target: { value: "7" } });
    expect(tegel).toHaveTextContent("1training");
    expect(tegel).toHaveTextContent("16,0 km");
    expect(localStorage.getItem("tc-sport-periode")).toBe("7");
    localStorage.removeItem("tc-sport-periode");
  });
});
