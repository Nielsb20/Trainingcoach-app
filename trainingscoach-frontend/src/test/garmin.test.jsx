import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import CardioTab from "../components/CardioTab";
import GarminPanel from "../components/GarminPanel";
import * as api from "../api/client";

const basis = { actief: true, bezig: false, wacht: false, klaarAt: null, gelukt: null, melding: "", volgendeAt: null };
const open = async () => {
  const kop = await screen.findByRole("button", { name: /Garmin ophalen/ });
  if (kop.getAttribute("aria-expanded") !== "true") fireEvent.click(kop);
};

describe("Garmin ophalen", () => {
  it("haalt op en ververst daarna de app", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const klaar = { ...basis, klaarAt: Date.now(), gelukt: true, melding: "1 krachtactiviteiten opgehaald." };
    vi.spyOn(api, "getGarmin").mockResolvedValueOnce(basis).mockResolvedValue(klaar);
    vi.spyOn(api, "haalGarminOp").mockResolvedValue({ ...basis, wacht: true });
    const onOpgehaald = vi.fn();
    render(<GarminPanel onOpgehaald={onOpgehaald} />);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Nu ophalen" }));
    expect(await screen.findByRole("button", { name: "Begint zo…" })).toBeDisabled();
    expect(onOpgehaald).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4100);
    await waitFor(() => expect(onOpgehaald).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/1 krachtactiviteiten opgehaald/)).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("zegt wat er nog moet als het script niet langskomt", async () => {
    vi.spyOn(api, "getGarmin").mockResolvedValue({ ...basis, actief: false });
    render(<GarminPanel />);
    await open();
    expect(screen.getByLabelText("Regel voor crontab").value).toContain("--op-verzoek");
    expect(screen.queryByRole("button", { name: "Nu ophalen" })).toBeNull();
  });
});

it("staat bij Loggen, Cardio", async () => {
  vi.spyOn(api, "getGarmin").mockResolvedValue(basis);
  render(<CardioTab cardioLogs={[]} weightLogs={[]} addCardioLog={vi.fn()} addCardioLogsBulk={vi.fn()} />);
  expect(await screen.findByRole("button", { name: /Garmin ophalen/ })).toBeInTheDocument();
});
