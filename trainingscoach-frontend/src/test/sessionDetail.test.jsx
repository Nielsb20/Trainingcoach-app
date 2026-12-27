import { describe, it, expect, vi, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SessionDetail from "../components/SessionDetail";
import * as api from "../api/client";

afterEach(() => vi.restoreAllMocks());
const toon = async (route, profile = null) => {
  vi.spyOn(api, "getSessionDetail").mockResolvedValue({
    sessie: { id: "a", type: "Wandelen", date: "2026-12-27", duration_min: 37, distance_km: 3.23, profile }, route,
    berekend: { gemSnelheidKmu: 5.3, tss: 8 }, zones: { beschikbaar: false }, vermogenscurve: null, drift: null,
    vergelijking: { aantalVergelijkbaar: 0, sessies: [] }, evenement: null, feedback: null,
  });
  render(<SessionDetail sessionId="a" onClose={() => {}} />);
  await screen.findByText("3,23 km");
};

describe("Analyse van een training", () => {
  it("toont de route", async () => {
    await toon("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    expect(screen.getByRole("img", { name: "Je route" })).toBeInTheDocument();
  });
  it("laat het blok weg als er geen route is", async () => {
    await toon(null);
    expect(screen.queryByText("Route")).not.toBeInTheDocument();
  });
  it("laat je de tweede lijn van het verloop kiezen, uit wat er gemeten is", async () => {
    await toon(null, [{ tMin: 0, gemHartslag: 90, gemSnelheidKmu: 5, hoogte: 3 }, { tMin: 1, gemHartslag: 95, gemSnelheidKmu: 5.4, hoogte: 4 }]);
    expect(screen.queryByRole("button", { name: "Vermogen" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Snelheid" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Hoogte" }));
    expect(screen.getByRole("button", { name: "Hoogte" })).toHaveAttribute("aria-pressed", "true");
  });
});
