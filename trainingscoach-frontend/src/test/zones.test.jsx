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

  it("toont de FTP-geschiedenis en laat je de FTP opnieuw bevestigen", async () => {
    vi.spyOn(api, "getZoneDistribution").mockResolvedValue({ available: false, reason: "Nog niets." });
    const vandaag = new Date().toLocaleDateString("sv-SE");
    const setSchema = vi.fn();
    const met = (extra) => ({ ...schema, profile: { ...schema.profile, ftp: 250, ...extra } });
    const toon = (s) => <AnalyseTab embedded schema={s} setSchema={setSchema} schemaBewaard={0} />;
    const { rerender } = render(toon(met({ ftpBevestigdOp: null, ftpHistorie: [] })));
    fireEvent.click(screen.getByRole("button", { name: /Je hartslag, FTP/ }));
    expect(screen.getByText(/is niet bekend/)).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "FTP-geschiedenis" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Klopt nog" }));
    expect(setSchema).toHaveBeenCalledWith(met({ ftpBevestigdOp: vandaag, ftpHistorie: [] }));

    rerender(toon(met({ ftpBevestigdOp: vandaag, ftpHistorie: [{ datum: "", ftp: 200 }, { datum: vandaag, ftp: 250 }] })));
    expect(screen.getByText(/Laatst bevestigd op/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Klopt nog" })).toBeNull();
    const rijen = screen.getByRole("table", { name: "FTP-geschiedenis" }).querySelectorAll("tbody tr");
    expect(rijen).toHaveLength(2);
    expect(rijen[0]).toHaveTextContent("250 W"); // de nieuwste bovenaan
    expect(rijen[1]).toHaveTextContent("eerder200 W");
    expect(await screen.findByText("Nog niets.")).toBeInTheDocument();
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
