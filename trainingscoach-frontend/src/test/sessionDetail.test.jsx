import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import SessionDetail from "../components/SessionDetail";
import * as api from "../api/client";

afterEach(() => vi.restoreAllMocks());
const toon = async (route) => {
  vi.spyOn(api, "getSessionDetail").mockResolvedValue({
    sessie: { id: "a", type: "Wandelen", date: "2026-12-27", duration_min: 37, distance_km: 3.23, profile: null }, route,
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
});
