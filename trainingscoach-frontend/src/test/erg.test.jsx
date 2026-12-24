import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

import IndoorTab from "../components/IndoorTab";
import { STANDAARD_TRAININGEN } from "../lib/standaardTrainingen";
import ErgRit from "../components/ErgRit";
import { Trainer, parseIndoorBikeData, parseCrank, cadenceBetween, bluetoothSupport } from "../lib/trainer";
import { parseButtons } from "../lib/zwiftClick";
import { averages, ErgRide, toSegments, storeRide, storedRide } from "../lib/ergRide";
import * as api from "../api/client";
import { installFakeTrainer } from "./fakeTrainer";

const BLOKKEN = [
  { soort: "warmup", minuten: 10, pctFtp: 50, pctFtpTot: 70 },
  { soort: "interval", herhalingen: 2, aanMinuten: 5, uitMinuten: 2, aanPctFtp: 100, uitPctFtp: 50, tekst: "Blijf zitten" },
  { soort: "cooldown", minuten: 5, pctFtp: 60, pctFtpTot: 40 },
];
const view = (...bytes) => new DataView(new Uint8Array(bytes).buffer);

beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-24T19:00:00") }));
afterEach(() => { vi.useRealTimers(); delete navigator.bluetooth; });

describe("Metingen van de trainer lezen", () => {
  it("slaat de velden vóór het vermogen over, welke er ook in zitten", () => {
    expect(parseIndoorBikeData(view(0x44, 0, 1, 2, 180, 0, 200, 0))).toEqual({ cadence: 90, power: 200 });
    // Alle velden: snelheid, gem., cadans, gem., afstand, weerstand, vermogen, gem., energie, hartslag.
    expect(parseIndoorBikeData(view(0xfe, 0x03, 1, 1, 2, 2, 170, 0, 3, 3, 4, 4, 4, 5, 5, 0x2c, 0x01, 6, 6, 7, 7, 7, 7, 7, 141)))
      .toEqual({ cadence: 85, power: 300, hr: 141 });
    // Bit 0 aan: geen snelheid in dit bericht.
    expect(parseIndoorBikeData(view(0x41, 0, 150, 0))).toEqual({ power: 150 });
  });

  it("rekent cadans uit de krankteller, ook als die rondloopt", () => {
    const a = parseCrank(view(0x20, 0, 0, 0, 0xff, 0xff, 0x00, 0xfc));
    const b = parseCrank(view(0x20, 0, 0, 0, 0x02, 0x00, 0x00, 0x04));
    expect(cadenceBetween(a, b)).toBe(90);
    expect(cadenceBetween(b, b)).toBeNull();
  });
});

describe("ErgRide", () => {
  const ride = (seconds, { r, from = 0, power = 200 }) => {
    for (let s = 1; s <= seconds; s += 1) {
      const now = from + s * 1000;
      if (power !== null) r.measure({ power, cadence: power ? 90 : 0 }, now);
      r.tick(now);
    }
    return from + seconds * 1000;
  };

  it("volgt de blokken in watt, met oplopende warm-up en uitgeschreven intervallen", () => {
    const r = new ErgRide({ segments: toSegments(BLOKKEN, 250) });
    expect(r.planSeconds).toBe(29 * 60);
    r.start(0);
    let now = ride(301, { r });
    expect(r.target(now)).toBe(150); // halverwege 50% -> 70%
    now = ride(300, { r, from: now });
    expect(r.block().label).toBe("Interval 1 van 2");
    expect(r.target(now)).toBe(250);
    now = ride(300, { r, from: now });
    expect(r.target(now)).toBe(125);
    now = ride(20 * 60, { r, from: now });
    expect(r.planDone).toBe(true);
    expect(r.ridden).toBeGreaterThan(29 * 60); // doorrijden na het plan telt gewoon mee
  });

  it("zet de tijd stil als je stopt met trappen en bouwt het vermogen rustig weer op", () => {
    const r = new ErgRide({ watts: 200 });
    r.start(0);
    let now = ride(5, { r, power: 0 });
    expect(r.status).toBe("wacht");
    expect(r.ridden).toBe(0);
    now = ride(60, { r, from: now });
    expect(r.target(now)).toBe(200);
    const gereden = r.ridden;
    now = ride(120, { r, from: now, power: 0 });
    expect(r.status).toBe("wacht");
    expect(r.ridden - gereden).toBeLessThan(5);
    expect(r.target(now)).toBe(100);
    now = ride(1, { r, from: now });
    expect(r.target(now)).toBeLessThan(120);
    now = ride(9, { r, from: now });
    expect(r.target(now)).toBe(200);
  });

  it("houdt wegvallende metingen voor stilstand, niet voor doortrappen", () => {
    const r = new ErgRide({ watts: 200 });
    r.start(0);
    const now = ride(30, { r });
    ride(60, { r, from: now, power: null });
    expect(r.status).toBe("wacht");
    expect(r.ridden).toBeLessThan(40);
  });

  it("legt elke gereden seconde één keer vast, ook als de klok hapert", () => {
    const r = new ErgRide({ watts: 200 });
    r.start(0);
    for (const now of [100, 700, 1300, 3900, 4000, 7100, 7900, 9200]) {
      r.measure({ power: 180, cadence: 90 }, now);
      r.tick(now);
    }
    expect(r.samples.map((s) => s[0])).toEqual(Array.from({ length: r.samples.length }, (_, i) => i));
    expect(r.samples.length).toBe(Math.floor(r.ridden) + 1);
  });

  it("past het vermogen aan en slaat een blok over zonder er tijd bij te verzinnen", () => {
    const r = new ErgRide({ segments: toSegments(BLOKKEN, 250) });
    r.start(0);
    const now = ride(20, { r });
    r.skipBlock();
    r.adjust(-5);
    expect(r.target(now)).toBe(238);
    expect(r.ridden).toBeLessThan(21);
  });
});

describe("Gemiddelden", () => {
  it("volgen dezelfde regels als de opgeslagen rit", () => {
    expect(averages([[0, 100, 80, null], [1, 0, 0, 140], [2, 200, 90, 150]])).toEqual({ power: 100, cadence: 85, hr: 145 });
    expect(averages([])).toEqual({ power: null, cadence: null, hr: null });
  });
});

describe("Trainer", () => {
  const maak = async (opties) => {
    const sim = installFakeTrainer(window, opties);
    const statussen = [];
    const metingen = [];
    const t = new Trainer({ onData: (d) => metingen.push(d), onStatus: (s, m) => statussen.push([s, m]) });
    const klaar = t.connect();
    await vi.advanceTimersByTimeAsync(100);
    await klaar;
    return { sim, t, statussen, metingen };
  };
  const zet = async (t, w) => { t.setTarget(w); await vi.advanceTimersByTimeAsync(50); };

  it("vraagt eerst de besturing en stuurt een doel alleen als het verandert", async () => {
    const { sim, t } = await maak();
    expect(sim.log[0]).toEqual([0x00]);
    await zet(t, 200);
    await zet(t, 200);
    await zet(t, 205.4);
    expect(sim.targets()).toEqual([200, 205]);
    await zet(t, 5000);
    expect(sim.target).toBe(1800); // het maximum dat de trainer zelf opgeeft
  });

  it("stuurt nooit twee opdrachten door elkaar", async () => {
    const { sim, t, statussen } = await maak();
    for (let w = 100; w < 130; w += 1) t.setTarget(w);
    await vi.advanceTimersByTimeAsync(500);
    expect(sim.target).toBe(129);
    expect(statussen.at(-1)[0]).toBe("verbonden");
  });

  it("neemt de besturing terug als een andere app die overnam", async () => {
    const { sim, t } = await maak();
    await zet(t, 200);
    sim.loseControl();
    sim.target = 0;
    await zet(t, 200);
    expect(sim.target).toBe(200);
  });

  it("herstelt een weggevallen verbinding en zet het doel opnieuw", async () => {
    const { sim, t, statussen } = await maak();
    await zet(t, 200);
    sim.unreachable = true;
    sim.drop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(statussen.at(-1)[0]).toBe("herverbinden");
    sim.unreachable = false;
    sim.target = null;
    await vi.advanceTimersByTimeAsync(10000);
    expect(statussen.at(-1)[0]).toBe("verbonden");
    expect(sim.target).toBe(200);
  });

  it("waarschuwt als de trainer niet meer op opdrachten reageert", async () => {
    const { sim, t, statussen } = await maak();
    sim.silent = true;
    for (let i = 0; i < 40; i += 1) { t.setTarget(150); await vi.advanceTimersByTimeAsync(500); }
    expect(statussen.at(-1)[0]).toBe("geen-besturing");
    sim.silent = false;
    for (let i = 0; i < 20; i += 1) { t.setTarget(150); await vi.advanceTimersByTimeAsync(500); }
    expect(statussen.at(-1)[0]).toBe("verbonden");
    expect(sim.target).toBe(150);
  });

  it("haalt cadans uit de vermogensmeting als de trainer hem niet zelf meestuurt", async () => {
    const { sim, metingen } = await maak({ cadenceIn: "cps" });
    sim.pedalling = true;
    for (let i = 0; i < 3; i += 1) sim.measure();
    expect(metingen.at(-1).cadence).toBe(90);
  });

  it("laat de weerstand los en verbindt niet opnieuw als je zelf stopt", async () => {
    const { sim, t } = await maak();
    await zet(t, 200);
    const klaar = t.close();
    await vi.advanceTimersByTimeAsync(100);
    await klaar;
    const aantal = sim.log.length;
    expect(sim.log.at(-1)).toEqual([0x08, 0x01]);
    await vi.advanceTimersByTimeAsync(60000);
    expect(sim.log.length).toBe(aantal);
  });
});

describe("Ritscherm", () => {
  const plan = { id: "p1", type: "Fietsen (interval)", structuur: BLOKKEN };
  const klik = async (naam) => {
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: naam })); await vi.advanceTimersByTimeAsync(100); });
  };
  const rij = async (sim, seconden) => {
    for (let i = 0; i < seconden; i += 1) {
      await act(async () => { sim.measure(); await vi.advanceTimersByTimeAsync(1000); });
    }
  };

  it("rijdt een geplande training en bewaart de metingen", async () => {
    const sim = installFakeTrainer();
    const opslaan = vi.spyOn(api, "saveTrainerRide").mockResolvedValue({ id: "x" });
    const onSaved = vi.fn();
    render(<ErgRit plan={plan} ftp={250} onClose={vi.fn()} onSaved={onSaved} />);

    await klik(/Verbind je trainer/);
    expect(sim.targets()).toEqual([]); // nog geen weerstand vóór je start
    await klik(/^Start$/);
    expect(screen.getByText(/Begin met trappen/)).toBeInTheDocument();
    sim.pedalling = true;
    await rij(sim, 90);
    expect(sim.target).toBeGreaterThanOrEqual(125);
    expect(storedRide()?.samples.length).toBeGreaterThan(60);

    await klik(/Volgend blok/);
    await rij(sim, 2);
    expect(sim.target).toBe(250);
    expect(screen.getByText("Blijf zitten")).toBeInTheDocument();

    await klik(/Stop/);
    await klik(/Rit opslaan/);
    const rit = opslaan.mock.calls[0][0];
    expect(rit.planId).toBe("p1");
    expect(rit.date).toBe("2026-12-24");
    expect(rit.samples.length).toBeGreaterThan(85);
    expect(onSaved).toHaveBeenCalled();
    expect(storedRide()).toBeNull();
  });

  it("toont en bewaart de hartslag van een band die aan de trainer hangt", async () => {
    const sim = installFakeTrainer(window, { strap: true });
    const opslaan = vi.spyOn(api, "saveTrainerRide").mockResolvedValue({ id: "x" });
    render(<ErgRit ftp={250} onClose={vi.fn()} onSaved={vi.fn()} />);
    await klik(/Verbind je trainer/);
    await klik(/^Start$/);
    sim.pedalling = true;
    await rij(sim, 70);
    expect(screen.getAllByText("141")).toHaveLength(2); // nu en gemiddeld
    expect(screen.queryByRole("button", { name: /Hartslagmeter koppelen/ })).toBeNull();
    await klik(/Stop/);
    await klik(/Rit opslaan/);
    expect(opslaan.mock.calls[0][0].samples.at(-1)[3]).toBe(141);
  });

  it("laat zich bedienen met de rechter Zwift Click", async () => {
    const sim = installFakeTrainer();
    render(<ErgRit plan={plan} ftp={250} onClose={vi.fn()} onSaved={vi.fn()} />);
    await klik(/Verbind je trainer/);
    await klik(/Zwift Click koppelen/);
    const druk = async (bit) => { await act(async () => { sim.click.press(bit); await vi.advanceTimersByTimeAsync(10); }); };

    await druk(0x10); // A start de rit
    sim.pedalling = true;
    await rij(sim, 10);
    await druk(0x40); // Y: volgend blok
    await druk(0x1000); // + : één stap, ook al herhaalt de knop zich
    await rij(sim, 1);
    expect(sim.target).toBe(263);
    await druk(0x2000); // de andere gepubliceerde bit voor dezelfde knop
    await druk(0x20);
    await druk(0x20);
    await druk(0x20); // B: drie stappen terug
    await rij(sim, 1);
    expect(sim.target).toBe(238);
    await druk(0x10); // A: pauze
    expect(screen.getByRole("button", { name: /Verder/ })).toBeInTheDocument();

    await klik(/Stop/);
    await druk(0x10); // op het eindscherm doen de knoppen niets
    expect(screen.getByRole("button", { name: /Verder rijden/ })).toBeInTheDocument();
  });

  it("houdt de Click wakker en verbindt hem na een herstart opnieuw", async () => {
    const sim = installFakeTrainer();
    const { unmount } = render(<ErgRit ftp={250} onClose={vi.fn()} onSaved={vi.fn()} />);
    await klik(/Verbind je trainer/);
    await klik(/Zwift Click koppelen/);
    await act(async () => { await vi.advanceTimersByTimeAsync(55000); });
    expect(sim.click.log).toContainEqual([0x18]);
    expect(sim.click.connects).toBe(2);
    await act(async () => { sim.click.press(0x1000); });
    expect(screen.getByText("155 W")).toBeInTheDocument(); // 60% van FTP, plus 5
    unmount();
    await vi.advanceTimersByTimeAsync(120000);
    expect(sim.click.connects).toBe(2);
  });

  it("zegt het als je de vergrendelde linker Click koos", async () => {
    const sim = installFakeTrainer();
    sim.click.locked = true;
    render(<ErgRit ftp={250} onClose={vi.fn()} onSaved={vi.fn()} />);
    await klik(/Zwift Click koppelen/);
    expect(screen.getByText(/linker Click/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Zwift Click koppelen/ })).toBeInTheDocument();
  });

  it("leest ook de eerste Click, met plus en min op één knop", () => {
    expect(parseButtons(view(0x37, 0x08, 0, 0x10, 1))).toEqual(["plus"]);
    expect(parseButtons(view(0x37, 0x08, 1, 0x10, 0))).toEqual(["min"]);
    expect(parseButtons(view(0x37, 0x08, 1, 0x10, 1))).toEqual([]);
    expect(parseButtons(view(0x19, 0x10, 0x5d))).toBeNull(); // batterijstand
  });

  const rijEnStop = async (props) => {
    const sim = installFakeTrainer();
    vi.spyOn(api, "saveTrainerRide").mockResolvedValue({ id: "x" });
    render(<ErgRit ftp={250} onClose={vi.fn()} {...props} />);
    await klik(/Verbind je trainer/);
    await klik(/^Start$/);
    sim.pedalling = true;
    await rij(sim, 70);
    await klik(/Stop/);
  };

  it("stuurt de rit na het opslaan naar Strava, en verliest hem niet als dat mislukt", async () => {
    vi.spyOn(api, "getStravaStatus").mockResolvedValue({ connected: true, canUpload: true });
    const upload = vi.spyOn(api, "uploadToStrava").mockRejectedValue(new Error("Strava ligt eruit."));
    const onSaved = vi.fn();
    await rijEnStop({ onSaved });
    await klik(/Rit opslaan/);
    expect(api.saveTrainerRide.mock.calls.at(-1)[0].startedAt).toBeGreaterThan(0);
    expect(upload).toHaveBeenCalledWith("x");
    expect(screen.getByText(/De rit is opgeslagen/)).toBeInTheDocument();
    expect(screen.getByText(/Strava ligt eruit/)).toBeInTheDocument();
    expect(storedRide()).toBeNull();
    await klik(/Klaar/);
    expect(onSaved).toHaveBeenCalledWith({ id: "x" });
  });

  it("stuurt niets naar Strava als je het vinkje weghaalt, en onthoudt dat", async () => {
    vi.spyOn(api, "getStravaStatus").mockResolvedValue({ connected: true, canUpload: true });
    const upload = vi.spyOn(api, "uploadToStrava").mockClear();
    const onSaved = vi.fn();
    await rijEnStop({ onSaved });
    fireEvent.click(screen.getByLabelText("Ook naar Strava sturen"));
    await klik(/Rit opslaan/);
    expect(onSaved).toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(localStorage.getItem("tc-rit-naar-strava")).toBe("nee");
    localStorage.removeItem("tc-rit-naar-strava");
  });

  it("houdt de rit vast als opslaan mislukt", async () => {
    const sim = installFakeTrainer();
    vi.spyOn(api, "saveTrainerRide").mockRejectedValue(new Error("server plat"));
    render(<ErgRit ftp={250} onClose={vi.fn()} onSaved={vi.fn()} />);
    await klik(/Verbind je trainer/);
    await klik(/^Start$/);
    sim.pedalling = true;
    await rij(sim, 70);
    await klik(/Stop/);
    await klik(/Rit opslaan/);
    expect(screen.getByText(/server plat/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Rit opslaan/ })).toBeEnabled();
    expect(storedRide()).not.toBeNull();
  });

  it("legt uit wat je moet instellen als bluetooth op http geblokkeerd is", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 15) Chrome/143.0 Mobile");
    window.isSecureContext = false;
    expect(bluetoothSupport()).toBe("onveilig");
    render(<ErgRit ftp={250} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByText(/unsafely-treat-insecure-origin-as-secure/)).toBeInTheDocument();
    expect(screen.getByText(window.location.origin)).toBeInTheDocument();
  });

  it("vraagt om een FTP in plaats van een training op gokwerk te rijden", () => {
    installFakeTrainer();
    render(<ErgRit plan={plan} ftp={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByText(/FTP/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Verbind/ })).toBeNull();
  });

  it("negeert een onleesbare noodkopie", () => {
    storeRide({ samples: [[0, 1, 2, 3]] });
    expect(storedRide()).toBeNull();
  });
});

describe("Indoor training", () => {
  const plan = (id, extra) => ({ id, date: "2026-12-24", type: "Fietsen", discipline: "cardio", status: "gepland", structuur: BLOKKEN, ...extra });
  const toon = async (plans) => {
    vi.spyOn(api, "getPlannedRange").mockImplementation(plans);
    const onStart = vi.fn();
    await act(async () => { render(<IndoorTab ftp={250} cardioLogs={[]} onStart={onStart} />); });
    return onStart;
  };

  it("biedt alleen fietstrainingen aan die nog moeten gebeuren", async () => {
    const onStart = await toon(async () => ({ plans: [
      plan("ja", { description: "Drempelwerk" }),
      plan("gedaan", { status: "gedaan", description: "Al gereden" }),
      plan("lopen", { type: "Hardlopen", description: "Duurloop" }),
      plan("kracht", { type: "Kracht", discipline: "kracht", description: "Benen" }),
      plan("kaal", { structuur: null, description: "Nog zonder blokken" }),
    ] }));
    expect(screen.getByText("Drempelwerk")).toBeInTheDocument();
    for (const weg of ["Al gereden", "Duurloop", "Benen"]) expect(screen.queryByText(weg)).toBeNull();
    // Zonder blokken geen Start, wel de weg ernaartoe.
    expect(screen.getByText("Nog zonder blokken")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Maak een trainingsbestand/ })).toHaveLength(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Start" })[0]);
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ id: "ja" }));
  });

  it("blijft bruikbaar als de planning niet op te halen is", async () => {
    const onStart = await toon(async () => { throw new Error("server plat"); });
    expect(screen.getByText(/server plat/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "5 watt meer" }));
    fireEvent.click(screen.getByRole("button", { name: /Start vrije rit/ }));
    expect(onStart).toHaveBeenLastCalledWith(null);
    // Het ritscherm begint op het vermogen dat je hier koos.
    installFakeTrainer();
    render(<ErgRit ftp={250} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getAllByText("155 W").length).toBe(2);
  });

  it("laat een rit die nog niet op Strava staat alsnog versturen", async () => {
    const status = vi.spyOn(api, "getStravaStatus").mockResolvedValue({ connected: true, canUpload: true });
    const lijst = vi.spyOn(api, "getStravaUploads").mockResolvedValue({ ritten: [{ id: "r1", date: "2026-12-23", naam: "Duurrit gisteren", minuten: 60 }] });
    const upload = vi.spyOn(api, "uploadToStrava").mockResolvedValue({ activityId: 900 });
    await toon(async () => ({ plans: [] }));
    expect(screen.getByText(/Duurrit gisteren/)).toBeInTheDocument();
    lijst.mockResolvedValue({ ritten: [] });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Naar Strava" })); });
    expect(upload).toHaveBeenCalledWith("r1");
    expect(screen.getByText("De rit staat op Strava.")).toBeInTheDocument();
    status.mockRestore();
    lijst.mockRestore();
  });

  it("heeft standaardtrainingen waarvan elk blok te rijden is", () => {
    for (const t of STANDAARD_TRAININGEN) {
      for (const s of toSegments(t.structuur, 250)) {
        expect(s.seconds).toBeGreaterThan(0);
        expect(s.from).toBeGreaterThan(0);
        expect(s.to).toBeGreaterThan(0);
      }
    }
  });
});
