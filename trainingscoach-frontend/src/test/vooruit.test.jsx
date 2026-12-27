import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";

import RpeKeuze from "../components/shared/RpeKeuze";
import PauzePaneel from "../components/shared/PauzePaneel";
import { vooruitTekst } from "../components/shared/VormVooruit";
import WeekTab from "../components/WeekTab";
import ErgRit from "../components/ErgRit";
import { ErgRide, toSegments } from "../lib/ergRide";
import { FTP_TEST } from "../lib/standaardTrainingen";
import * as api from "../api/client";
import { installFakeTrainer } from "./fakeTrainer";

describe("Hoe zwaar voelde het", () => {
  it("bewaart met één tik en haalt weg met nog een tik", async () => {
    const bewaar = vi.spyOn(api, "setCardioRpe").mockResolvedValue({});
    render(<RpeKeuze sessieId="r1" waarde={null} vraag="Hoe zwaar?" />);
    const zeven = screen.getByRole("button", { name: "7, zwaar" });
    await act(async () => fireEvent.click(zeven));
    expect(zeven).toHaveAttribute("aria-pressed", "true");
    await act(async () => fireEvent.click(zeven));
    expect(bewaar.mock.calls).toEqual([["r1", 7], ["r1", null]]);
  });

  it("springt terug en zegt het als opslaan mislukt", async () => {
    vi.spyOn(api, "setCardioRpe").mockRejectedValue(new Error("geen verbinding"));
    render(<RpeKeuze sessieId="r1" waarde={3} vraag="Hoe zwaar?" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "8" })));
    expect(screen.getByRole("alert")).toHaveTextContent("geen verbinding");
    expect(screen.getByRole("button", { name: "3, licht" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Pauze", () => {
  it("bewaart een periode en laat een lopende pauze eerder stoppen", async () => {
    const bewaar = vi.spyOn(api, "savePauze").mockResolvedValue({});
    const dag = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv-SE"); };
    render(<PauzePaneel pauzes={[{ id: "a", van: dag(-3), tot: dag(3), reden: "vakantie" }, { id: "oud", van: dag(-30), tot: dag(-20), reden: "ziek" }]}
      onGewijzigd={vi.fn()} onFout={vi.fn()} />);
    expect(screen.queryByText(/^Ziek:/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Van"), { target: { value: dag(10) } });
    expect(screen.getByLabelText("Tot en met")).toHaveValue(dag(10)); // schuift mee
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Pauze opslaan/ })));
    expect(bewaar.mock.calls[0][1]).toEqual({ van: dag(10), tot: dag(10), reden: "vakantie" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Ik train weer" })));
    expect(bewaar.mock.calls[1]).toEqual(["a", expect.objectContaining({ tot: dag(-1) })]);
  });
});

describe("Vorm vooruit", () => {
  const dagen = [{ date: "2026-12-26", vorm: 7 }, { date: "2026-12-27", vorm: 6 }, { date: "2026-12-28", vorm: -14.4 }];
  it("belooft niets over een evenement waar de planning nog niet tot reikt", () => {
    const e = { naam: "Toertocht", vorm: 12, zeker: false };
    expect(vooruitTekst({ dagen, evenement: e, gevuldTot: "2026-12-28" })).toMatch(/nog niet gevuld tot Toertocht/);
    expect(vooruitTekst({ dagen, evenement: { ...e, zeker: true }, gevuldTot: "2026-12-28" })).toMatch(/vorm van \+12 \(fris\)/);
  });
  it("noemt het laagste punt, en eerst een te zware week", () => {
    expect(vooruitTekst({ dagen, evenement: null, gevuldTot: "2026-12-28" })).toMatch(/ma 28 dec: −14 \(licht belast\)/);
    expect(vooruitTekst({ dagen, gevuldTot: "2026-12-28", teVeel: { van: "2026-12-27", tot: "2027-01-02", totaal: 300, gewend: 90 } }))
      .toMatch(/^Van zo 27 dec .*300 punten/);
  });
});

describe("Week", () => {
  const week = {
    van: "2026-12-21", tot: "2026-12-27", lopend: true, pauzes: [], blok: null,
    aantallen: { gedaan: 2, overgeslagen: 1, open: 1, extra: 1, pauze: 0 },
    sessies: [{ datum: "2026-12-22", discipline: "cardio", type: "Fietsen", id: "r1", status: "gedaan", gedaan: { duurMin: 60, rpe: 6 } },
      { datum: "2026-12-23", discipline: "kracht", type: "Kracht licht", id: null, status: "overgeslagen", gedaan: null }],
    minuten: { cardio: 60, kracht: 45, normaal: 120 }, punten: { week: 90, vorigeWeek: 70 }, fitheid: { begin: 12, eind: 13.2 }, vorm: null,
    slaap: { gemiddeld: null, normaal: null }, krachtRecords: [{ naam: "Squat", nu: 80.5, eerder: 77 }], voeldeZwaarder: [],
    volgendeWeek: { van: "2026-12-28", blok: null, sessies: [] }, oordeel: null,
  };
  it("toont plan, resultaat en vraagt het oordeel van die week", async () => {
    const haal = vi.spyOn(api, "getWeek").mockResolvedValue(week);
    const oordeel = vi.spyOn(api, "getWeekOordeel").mockResolvedValue({ analyse: "Mooie week.", tips: [] });
    const open = vi.fn();
    render(<WeekTab onOpenSession={open} cardioLogs={[{ id: "r1", date: "2026-12-22", type: "Fietsen", duration_min: 60, rpe: 6 }, { id: "oud", date: "2026-12-20", type: "Fietsen", duration_min: 60 }]} />);
    expect(await screen.findByText("2 van 4 uit je planning, 1 extra")).toBeInTheDocument();
    expect(screen.getByText(/geschat maximum 80,5 kg/)).toBeInTheDocument();
    expect(screen.getByText("Je fitheid ging 1,2 omhoog.")).toBeInTheDocument();
    expect(screen.getByText("normaal 2u00 per week")).toBeInTheDocument();
    expect(screen.getByText("Niet gedaan: Kracht licht (wo)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Fietsen 1×/ }));
    const popup = screen.getByRole("dialog", { name: "Fietsen" });
    expect(popup).toHaveTextContent("Deze week");
    fireEvent.click(screen.getByTitle("Bekijk de analyse"));
    expect(open).toHaveBeenCalledWith("r1");
    fireEvent.click(screen.getByRole("button", { name: /Vraag beoordeling/ }));
    expect(await screen.findByText("Mooie week.")).toBeInTheDocument();
    expect(oordeel).toHaveBeenCalledWith("2026-12-21", false);
    fireEvent.click(screen.getByRole("button", { name: "Vorige week" }));
    await waitFor(() => expect(haal).toHaveBeenLastCalledWith("2026-12-14"));
  });

  it("bladert met een veeg, maar niet bij scrollen, vanaf de rand of voorbij deze week", async () => {
    const haal = vi.spyOn(api, "getWeek").mockImplementation(async (d) => ({ ...week, van: d < "2026-12-21" ? "2026-12-14" : "2026-12-21", tot: d < "2026-12-21" ? "2026-12-20" : "2099-12-27" }));
    const { container } = render(<WeekTab />);
    await screen.findByText("Wat je deed");
    haal.mockClear();
    const veeg = (van, naar) => {
      const el = container.querySelector(".tc-week");
      fireEvent.touchStart(el, { touches: [{ clientX: van[0], clientY: van[1] }] });
      fireEvent.touchEnd(el, { changedTouches: [{ clientX: naar[0], clientY: naar[1] }] });
    };
    veeg([200, 300], [120, 310]); // naar links: er is nog geen volgende week
    veeg([200, 300], [280, 420]); // vooral omlaag
    veeg([10, 300], [200, 300]); // vanaf de rand
    veeg([200, 300], [230, 300]); // te kort
    expect(haal).not.toHaveBeenCalled();
    veeg([200, 300], [300, 310]);
    await waitFor(() => expect(haal).toHaveBeenLastCalledWith("2026-12-14"));
    await screen.findByText(/14 dec 2026 tot en met/);
    veeg([300, 300], [180, 310]);
    await waitFor(() => expect(haal).toHaveBeenLastCalledWith("2026-12-21"));
  });
});

describe("FTP-test", () => {
  const segments = toSegments(FTP_TEST.structuur, 200);
  const rij = (r, van, seconden, meting) => {
    for (let s = 1; s <= seconden; s += 1) {
      const now = van + s * 1000;
      if (meting) r.measure(meting(r), now);
      r.tick(now);
    }
    return van + seconden * 1000;
  };
  const volgt = (r) => ({ power: r.plannedTarget(), cadence: 90 });

  it("wordt elke minuut 6% zwaarder en rekent 75% van de beste minuut", () => {
    const r = new ErgRide({ segments, test: true });
    r.start(0);
    let nu = rij(r, 0, 301, volgt);
    expect(r.block().label).toBe("Stap 1");
    expect(r.testResult()).toBeNull();
    nu = rij(r, nu, 60 * 14, volgt); // stap 1 tot en met 14, de laatste op 124%
    expect(r.testResult().minute).toBe(248);
    expect(r.testResult().ftp).toBe(186);
    // Cadans zakt weg: tien seconden later is de test voorbij.
    nu = rij(r, nu, 9, () => ({ power: 230, cadence: 40 }));
    expect(r.block().stap).toBe(true);
    nu = rij(r, nu, 4, () => ({ power: 230, cadence: 40 }));
    expect(r.block().label).toBe("Klaar, uitrijden");
    expect(r.plannedTarget()).toBe(80);
  });

  it("ziet stilstaan als het einde, maar een weggevallen verbinding niet", () => {
    const stil = new ErgRide({ segments, test: true });
    stil.start(0);
    rij(stil, rij(stil, 0, 400, volgt), 6, () => ({ power: 0, cadence: 0 }));
    expect(stil.block().label).toBe("Klaar, uitrijden");

    const weg = new ErgRide({ segments, test: true });
    weg.start(0);
    rij(weg, rij(weg, 0, 400, volgt), 30, null);
    expect(weg.status).toBe("wacht");
    expect(weg.block().stap).toBe(true);
  });

  describe("op het scherm", () => {
    beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-24T19:00:00") }));
    afterEach(() => { vi.useRealTimers(); delete navigator.bluetooth; });
    const klik = (naam) => act(async () => { fireEvent.click(screen.getByRole("button", { name: naam })); await vi.advanceTimersByTimeAsync(100); });

    it("zet de uitslag in je profiel als je dat wilt, ook zonder ingevulde FTP", async () => {
      const sim = installFakeTrainer();
      vi.spyOn(api, "saveTrainerRide").mockResolvedValue({ id: "x" });
      vi.spyOn(api, "getStravaStatus").mockResolvedValue({ connected: false });
      const onFtp = vi.fn();
      render(<ErgRit plan={FTP_TEST} ftp={null} onClose={vi.fn()} onSaved={vi.fn()} onFtp={onFtp} />);
      await klik(/Verbind je trainer/);
      await klik(/^Start$/);
      expect(screen.queryByRole("button", { name: "Zwaarder" })).toBeNull();
      sim.pedalling = true;
      for (let i = 0; i < 520; i += 1) await act(async () => { sim.measure(); await vi.advanceTimersByTimeAsync(1000); });
      await klik("Ik kan niet meer");
      expect(screen.getByText("Klaar, uitrijden")).toBeInTheDocument();
      await klik(/Stop/);
      const vinkje = screen.getByRole("checkbox", { name: /Zet mijn FTP op \d+ W/ });
      expect(vinkje).toBeChecked();
      await klik(/Rit opslaan/);
      expect(onFtp).toHaveBeenCalledWith(Number(vinkje.closest("label").textContent.match(/\d+/)[0]));
    });
  });
});
