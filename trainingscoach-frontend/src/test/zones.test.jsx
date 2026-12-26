import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import AnalyseTab from "../components/AnalyseTab";
import * as api from "../api/client";

const schema = { days: [], cardioDays: [], profile: { maxHr: 185, restingHr: 52, ftp: 211, thresholdPaceSecPerKm: null } };

describe("Hartslag en FTP bij Zones en FTP", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(api, "getPowerCurve").mockResolvedValue({ available: false, reason: "Nog geen vermogen." });
  });

  it("toont de waarden in de kop en laat ze daar aanpassen", async () => {
    vi.spyOn(api, "getZoneDistribution").mockResolvedValue({ available: false, reason: "Nog niets." });
    const setSchema = vi.fn();
    render(<AnalyseTab embedded schema={schema} setSchema={setSchema} schemaBewaard={0} />);
    const kop = screen.getByRole("button", { name: /Je hartslag, FTP/ });
    expect(kop).toHaveTextContent("max 185 · rust 52 · FTP 211 W");
    fireEvent.click(kop);
    fireEvent.change(screen.getByLabelText(/^FTP \//), { target: { value: "220" } });
    expect(setSchema).toHaveBeenCalledWith({ ...schema, profile: { ...schema.profile, ftp: 220 } });
    expect(await screen.findByText("Nog niets.")).toBeInTheDocument();
    expect(screen.getByText("Nog geen vermogen.")).toBeInTheDocument(); // allebei op één pagina
  });

  it("haalt de zoneverdeling opnieuw op zodra de wijziging is opgeslagen", async () => {
    const haal = vi.spyOn(api, "getZoneDistribution")
      .mockResolvedValueOnce({ available: false, reason: "Vul hierboven je max. hartslag in." })
      .mockResolvedValue({ available: false, reason: "Opnieuw ingedeeld." });
    haal.mockClear();
    const { rerender } = render(<AnalyseTab embedded schema={schema} setSchema={vi.fn()} schemaBewaard={0} />);
    expect(await screen.findByText(/Vul hierboven/)).toBeInTheDocument();
    rerender(<AnalyseTab embedded schema={schema} setSchema={vi.fn()} schemaBewaard={1} />);
    expect(await screen.findByText("Opnieuw ingedeeld.")).toBeInTheDocument();
    await waitFor(() => expect(haal).toHaveBeenCalledTimes(2));
  });
});
