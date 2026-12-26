import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import KrachtTab from "../components/KrachtTab";
import * as api from "../api/client";
import { gooiOpnameWeg } from "../lib/hartslagOpname";

const schema = { days: [{ id: "d1", name: "Dinsdag", exercises: [{ id: "e1", name: "Squat", targetSets: 1, targetReps: 5 }] }], cardioDays: [] };
let band;

/** Een band die alleen in het geheugen bestaat, achter de echte bluetooth-aanroepen. */
function nepBand() {
  const meting = new EventTarget();
  meting.startNotifications = async () => meting;
  const apparaat = new EventTarget();
  apparaat.name = "CIRQA";
  apparaat.gatt = {
    connected: false,
    connect: async () => { apparaat.gatt.connected = true; return { getPrimaryService: async () => ({ getCharacteristic: async () => meting }) }; },
    disconnect: () => { apparaat.gatt.connected = false; },
  };
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: { requestDevice: async () => apparaat } });
  return {
    apparaat,
    sla: (tijd, hr) => act(() => {
      vi.setSystemTime(new Date(`2026-12-24T${tijd}`));
      meting.value = new DataView(new Uint8Array([0, hr]).buffer);
      meting.dispatchEvent(new Event("characteristicvaluechanged"));
    }),
  };
}

describe("Hartslagband bij kracht", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-24T18:00:00"), toFake: ["Date"] });
    vi.spyOn(api, "getPlannedRange").mockResolvedValue({ plans: [] });
    band = nepBand();
  });
  afterEach(() => { act(gooiOpnameWeg); vi.useRealTimers(); delete navigator.bluetooth; });
  const knop = (name) => screen.getAllByRole("button", { name })[0];
  const toon = () => {
    const addWorkoutLog = vi.fn(async (_entry, daarna) => { await daarna?.(); return true; });
    return { addWorkoutLog, ...render(<KrachtTab schema={schema} workoutLogs={[]} addWorkoutLog={addWorkoutLog} goToSchema={vi.fn()} />) };
  };

  it("gaat mee met de training, over de tijd dat de klok liep", async () => {
    const bewaar = vi.spyOn(api, "saveKrachtHartslag").mockRejectedValueOnce(new Error("geen verbinding")).mockResolvedValue({});
    const { addWorkoutLog } = toon();
    fireEvent.click(knop("Hartslagband koppelen"));
    await screen.findByLabelText("Hartslag nu");
    band.sla("18:01:00", 80); // nog niet begonnen
    band.sla("18:05:00", 100);
    fireEvent.click(knop("Start training"));
    band.sla("18:05:02", 101); // te kort na de vorige: wel tonen, niet bewaren
    expect(screen.getByLabelText("Hartslag nu")).toHaveTextContent("101");
    band.sla("18:06:00", 120);
    band.sla("18:20:00", 140);
    band.sla("18:30:00", 0); // ligt niet goed aan
    fireEvent.click(knop("Stop training"));
    band.sla("18:40:00", 90); // uitrusten telt niet

    fireEvent.change(await screen.findByLabelText("Squat set 1 gewicht"), { target: { value: "80" } });
    fireEvent.click(knop("Training opslaan"));
    await waitFor(() => expect(bewaar).toHaveBeenCalled());
    expect(bewaar.mock.calls[0][0]).toMatchObject({
      workoutLogId: addWorkoutLog.mock.calls[0][0].id, date: "2026-12-24", timeOfDay: "avond",
      metingen: [[0, 100], [60, 120], [900, 140]],
    });
    expect(band.apparaat.gatt.connected).toBe(false);

    // De training staat er, de hartslag nog niet: niets kwijt.
    expect(await screen.findByText(/nog niet opgeslagen: geen verbinding/)).toBeInTheDocument();
    fireEvent.click(knop("Hartslag opslaan"));
    expect(await screen.findByText(/Hartslag opgeslagen/)).toBeInTheDocument();
  });

  it("neemt ook op zonder dat je op dit apparaat logt", async () => {
    const bewaar = vi.spyOn(api, "saveKrachtHartslag").mockResolvedValue({});
    toon();
    fireEvent.click(knop("Hartslagband koppelen"));
    await screen.findByLabelText("Hartslag nu");
    band.sla("18:00:10", 100);
    band.sla("18:10:10", 110);
    fireEvent.click(knop("Hartslag opslaan"));
    await waitFor(() => expect(bewaar).toHaveBeenCalledWith(expect.objectContaining({ workoutLogId: null, metingen: [[0, 100], [600, 110]] })));
  });

  it("legt op een iPhone uit wat er wel kan", () => {
    delete navigator.bluetooth;
    toon();
    expect(screen.getByText("Bluefy")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hartslagband koppelen" })).toBeNull();
  });
});
