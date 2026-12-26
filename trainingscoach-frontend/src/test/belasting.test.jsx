import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import BelastingWeken from "../components/BelastingWeken";
import GeschiedenisTab from "../components/GeschiedenisTab";
import WeekTab from "../components/WeekTab";
import * as api from "../api/client";
import { computeForm, todayStr } from "../lib/calculations";
import { belastingBron, belastingPerWeek, maandagVan, plusDagen } from "../lib/dashboard";

const ma = maandagVan(todayStr());
const profiel = { ftp: 200, maxHr: 185, restingHr: 50 };
const cardioLogs = [
  { id: "r1", date: ma, type: "Fietsen", duration_min: 60, avg_power: 140 },
  { id: "z1", date: ma, type: "Zwemmen", duration_min: 30 },
  { id: "r0", date: plusDagen(ma, -7), type: "Fietsen", duration_min: 120, avg_power: 140 },
];
const workoutLogs = [{ id: "k1", date: ma, dayName: "Maandag", durationMin: 42, rpe: 6, exercises: [] }];

describe("Waar je belasting uit bestaat", () => {
  it("telt op tot dezelfde punten als je vorm, en deelt normaal door vier weken", () => {
    const [vorige, deze] = belastingPerWeek({ cardioLogs, workoutLogs, profiel, vandaag: todayStr(), aantal: 2 });
    expect(deze.punten).toBe(91);
    expect(deze.normaal).toBe(Math.round(vorige.punten / 4));
    expect(deze.sessies.map((t) => t.log.id)).toEqual(["r1", "k1", "z1"]);
    const { reeks } = computeForm({ cardioLogs, workoutLogs, wellnessLogs: [], profiel });
    expect(reeks.filter((d) => d.date >= ma).reduce((s, d) => s + d.tss, 0)).toBe(deze.punten);
    expect(deze.sessies.map(belastingBron)).toEqual(["60 min op 70% van je FTP", "42 min op RPE 6", "telt niet mee: geen duur, vermogen, hartslag of RPE"]);
  });

  it("laat op Belasting de trainingen van een andere week zien", () => {
    const open = vi.fn();
    render(<BelastingWeken cardioLogs={cardioLogs} workoutLogs={workoutLogs} profiel={profiel} onOpenSession={open} />);
    expect(screen.getByText("42 min op RPE 6")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Vorige week" }));
    expect(screen.queryByText("42 min op RPE 6")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("120 min op 70% van je FTP"));
    expect(open).toHaveBeenCalledWith("r0");
  });

  it("opent vanaf de tegel op Week", async () => {
    vi.spyOn(api, "getWeek").mockResolvedValue({
      van: ma, tot: plusDagen(ma, 6), lopend: true, pauzes: [], blok: null,
      aantallen: { gedaan: 0, overgeslagen: 0, open: 0, extra: 3, pauze: 0 }, sessies: [],
      minuten: { cardio: 90, kracht: 42, normaal: null }, punten: { week: 91, normaal: 25 }, fitheid: null, vorm: null,
      slaap: { gemiddeld: null, normaal: null }, krachtRecords: [], voeldeZwaarder: [], volgendeWeek: { sessies: [] }, oordeel: null,
    });
    const open = vi.fn();
    render(<WeekTab cardioLogs={cardioLogs} workoutLogs={workoutLogs} profiel={profiel} onOpenKracht={open} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Belasting/ }));
    const popup = within(screen.getByRole("dialog"));
    expect(popup.getByText("Belasting: 91 punten")).toBeInTheDocument();
    fireEvent.click(popup.getByText("42 min op RPE 6"));
    expect(open).toHaveBeenCalledWith("k1");
  });

  it("opent vanaf Vandaag het tabblad Belasting bij het blok over je vorm", async () => {
    vi.spyOn(api, "getWellnessLogs").mockResolvedValue([]);
    const naar = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = naar;
    render(<GeschiedenisTab schema={{ profile: profiel }} cardioLogs={cardioLogs} workoutLogs={workoutLogs} weightLogs={[]} sub="vorm" onSubChange={() => {}} />);
    const kop = await screen.findByText("Je vorm");
    expect(naar.mock.contexts).toContain(kop.closest(".tc-vormkop"));
    expect(screen.getByText("Belasting per week")).toBeInTheDocument();
    delete window.HTMLElement.prototype.scrollIntoView;
  });
});
