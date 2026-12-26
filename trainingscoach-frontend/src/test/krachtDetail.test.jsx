import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import KrachtDetail from "../components/KrachtDetail";
import GeschiedenisTab from "../components/GeschiedenisTab";
import * as api from "../api/client";

const data = {
  sessie: { id: "w1", date: "2026-12-26", timeOfDay: "ochtend", dayName: "Dinsdag", notes: "", rpe: 5, durationMin: 32 },
  berekend: { aantalSets: 2, volumeKg: 1200, sRpe: 160, tussenSetsSec: 125 },
  oefeningen: [{ naam: "Squat", sets: [{ weight: 50, reps: 6, tMin: 4, hartslag: 120 }, { weight: 52.5, reps: 6, tMin: 6.1, hartslag: 130 }],
    gepland: { sets: 2, herhalingen: 6, gewichtKg: 50 }, vorige: { datum: "2026-12-01", sets: [{ weight: 47.5, reps: 6 }, { weight: 47.5, reps: 6 }] } },
  { naam: "Plank", sets: [{ weight: 0, reps: 3, tMin: null, hartslag: null }], gepland: null, vorige: null }],
  plan: { omschrijving: "Licht blokje" },
  hartslag: { gemiddeld: 108, max: 155, duurMin: 32, verloop: [{ tMin: 0, gemHartslag: 90 }, { tMin: 4, gemHartslag: 120 }, { tMin: 8, gemHartslag: 130 }] },
  eerder: [], feedback: null,
};

describe("Analyse van een krachttraining", () => {
  it("toont sets, plan, vorige keer en hartslag, en vraagt de coach", async () => {
    vi.spyOn(api, "getKrachtDetail").mockResolvedValue(data);
    const vraag = vi.spyOn(api, "getKrachtFeedback").mockResolvedValue({ analyse: "Netjes gedaan.", tips: ["Squat naar 55 kg"] });
    render(<KrachtDetail logId="w1" onClose={vi.fn()} />);
    expect(await screen.findByText("50 kg × 6, 52,5 kg × 6")).toBeInTheDocument();
    expect(screen.getByText("2 × 6 op 50 kg")).toBeInTheDocument();
    expect(screen.getByText("2 × 6 op 47,5 kg")).toBeInTheDocument();
    expect(screen.getByText("3×")).toBeInTheDocument();
    expect(screen.getByText("2:05")).toBeInTheDocument();
    // De grafiek zelf tekent jsdom niet; wel staat er of er sets in zitten.
    expect(screen.getByText(/Elke oranje streep/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Vraag beoordeling" })); });
    expect(vraag).toHaveBeenCalledWith("w1", false);
    expect(screen.getByText("Netjes gedaan.")).toBeInTheDocument();
  });

  it("werkt zonder hartslag en plan", async () => {
    vi.spyOn(api, "getKrachtDetail").mockResolvedValue({ ...data, hartslag: null, plan: null, oefeningen: [data.oefeningen[1]] });
    render(<KrachtDetail logId="w1" onClose={vi.fn()} />);
    expect(await screen.findByText(/geen hartslag gevonden/)).toBeInTheDocument();
    expect(screen.queryByText("Gepland")).toBeNull();
  });

  it("opent met een klik op de regel in Voortgang, niet met de knoppen erin", () => {
    const open = vi.fn();
    const log = { id: "w1", date: "2026-12-26", exercises: [{ name: "Squat", sets: [{ weight: 50, reps: 6 }] }] };
    render(<GeschiedenisTab schema={{ days: [], profile: {} }} workoutLogs={[log]} cardioLogs={[]} weightLogs={[]} onOpenKracht={open} />);
    fireEvent.click(screen.getByTitle("Deze training bewerken"));
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle("Bekijk de analyse"));
    expect(open).toHaveBeenCalledWith("w1");
  });
});
