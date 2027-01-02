import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import BelastingWeken from "../components/BelastingWeken";
import GeschiedenisTab from "../components/GeschiedenisTab";
import WeekTab from "../components/WeekTab";
import * as api from "../api/client";
import { computeForm, todayStr } from "../lib/calculations";
import { adviesPunten } from "../lib/adviesPunten";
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

  it("zegt erbij waar de hartslag van een wandeling zonder meting vandaan komt", () => {
    const bron = (methode) => belastingBron({ methode, intensiteit: 0.5, duur: 60, rpe: 3 });
    expect(bron("hartslag (dagmeting)")).toBe("60 min, hartslag uit de dagmeting van Garmin, boven rust op 50% van je drempel");
    expect(bron("hartslag (eigen mediaan)")).toBe("60 min, geschat met je gewone wandelhartslag, boven rust op 50% van je drempel");
    expect(bron("hartslag (schatting)")).toBe("60 min, hartslag boven rust op 50% van je drempel");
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

  it("zet op het tabblad je vorm boven de belasting per week", async () => {
    vi.spyOn(api, "getWellnessLogs").mockResolvedValue([]);
    render(<GeschiedenisTab schema={{ profile: profiel }} cardioLogs={cardioLogs} workoutLogs={workoutLogs} weightLogs={[]} sub="belasting" onSubChange={() => {}} />);
    const vorm = await screen.findByText("Je vorm");
    expect(vorm.compareDocumentPosition(screen.getByText("Belasting per week")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  const begin = new Date(`${ma}T13:00:00`).getTime();
  const actieveDag = (extra) => ({ grens: 93, dagen: [
    { datum: ma, minuten: 120, volledig: 50, punten: 25, keuze: null, controleren: false,
      periodes: [{ begin, eind: begin + 120 * 60000, minuten: 120, hartslag: 104, punten: 50 }], ...extra },
  ] });

  it("telt actief overdag mee, en laat je kiezen hoe zwaar", async () => {
    const haal = vi.spyOn(api, "getDagactiviteit").mockResolvedValue(actieveDag());
    const kies = vi.spyOn(api, "kiesDagactiviteit").mockResolvedValue({});
    render(<BelastingWeken cardioLogs={cardioLogs} workoutLogs={workoutLogs} profiel={profiel} />);
    fireEvent.click(await screen.findByRole("button", { name: /Actief overdag.*2u00/ }));
    const som = (dagActief) => computeForm({ cardioLogs, workoutLogs, wellnessLogs: [], dagActief, profiel }).reeks.filter((d) => d.date >= ma).reduce((s, d) => s + d.tss, 0);
    expect(som(actieveDag().dagen)).toBe(116);
    expect(screen.getByText("116 punten")).toBeInTheDocument();
    const popup = within(screen.getByRole("dialog", { name: "Actief overdag" }));
    expect(popup.getByRole("button", { name: "Gewoon" })).toHaveAttribute("aria-pressed", "true");
    haal.mockResolvedValue(actieveDag({ punten: 38, keuze: "zwaar" }));
    fireEvent.click(popup.getByRole("button", { name: "Zwaar" }));
    expect(kies).toHaveBeenCalledWith(ma, "zwaar");
    expect(await screen.findByText("129 punten")).toBeInTheDocument();
    expect(popup.getByRole("button", { name: "Zwaar" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTitle("Sluiten"));
    fireEvent.click(screen.getByRole("button", { name: "Vorige week" }));
    expect(screen.queryByRole("button", { name: /Actief overdag/ })).not.toBeInTheDocument();
  });

  it("laat zien welk deel van je fitheid uit cardio, kracht en actief overdag komt", async () => {
    vi.spyOn(api, "getWellnessLogs").mockResolvedValue([]);
    vi.spyOn(api, "getDagactiviteit").mockResolvedValue(actieveDag());
    render(<GeschiedenisTab schema={{ profile: profiel }} cardioLogs={cardioLogs} workoutLogs={workoutLogs} weightLogs={[]} sub="belasting" onSubChange={() => {}} />);
    const { ctl, fitheidUit } = computeForm({ cardioLogs, workoutLogs, wellnessLogs: [], dagActief: actieveDag().dagen, profiel });
    expect(fitheidUit.actiefOverdag).toBeGreaterThan(0);
    const k = (n) => String(n).replace(".", ",");
    await waitFor(() => expect(screen.getByText(/^Je fitheid van/)).toHaveTextContent(
      `Je fitheid van ${k(ctl)} bestaat uit cardio ${k(fitheidUit.cardio)}, kracht ${k(fitheidUit.kracht)} en actief overdag ${k(fitheidUit.actiefOverdag)}.`
    ));
  });

  it("maakt er een wandeling van en haalt je trainingen opnieuw op", async () => {
    vi.spyOn(api, "getDagactiviteit").mockResolvedValue(actieveDag({ punten: 0, controleren: true }));
    const maak = vi.spyOn(api, "maakWandeling").mockResolvedValue({ id: "w" });
    const ververs = vi.fn();
    render(<BelastingWeken cardioLogs={cardioLogs} workoutLogs={workoutLogs} profiel={profiel} onWandeling={ververs} />);
    fireEvent.click(await screen.findByRole("button", { name: /wachten op je antwoord/ }));
    const popup = within(screen.getByRole("dialog", { name: "Actief overdag" }));
    expect(popup.getByText(/Was je ziek, kies dan Niet/)).toBeInTheDocument();
    expect(popup.getByRole("button", { name: "Gewoon" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(popup.getByRole("button", { name: /Was wandelen/ }));
    await waitFor(() => expect(ververs).toHaveBeenCalled());
    expect(maak).toHaveBeenCalledWith(ma, begin, begin + 120 * 60000);
  });

  it("vraagt op Vandaag of een dag na een onrustige nacht meetelt", () => {
    const punten = adviesPunten({ vandaag: todayStr(), dagActief: [{ datum: todayStr(), controleren: true }] });
    expect(punten[0].tekst).toMatch(/of dat je ziek was/);
    expect(punten[0].naar).toEqual(["voortgang", "week"]);
  });
});
