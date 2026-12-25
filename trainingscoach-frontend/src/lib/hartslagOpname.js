/**
 * De hartslag van een band opnemen terwijl je krachttraining doet.
 *
 * Eén opname voor de hele app en niet per scherm: tussen twee sets kijk je even
 * bij Planning, en dan moet de opname doorlopen. Hij staat ook op het apparaat,
 * want een telefoon gooit een pagina op de achtergrond zomaar weg.
 */
import { connectHeartRate } from "./trainer";
import * as api from "../api/client";
import { toDateStr } from "./calculations";
import { MAX_MINUTEN } from "./krachtsessie";

const KEY = "tc-kracht-hartslag";
// Eén meting per vijf tellen is genoeg voor een lijn en past in de opslag.
const STAP_MS = 5000;
const BEWAAR_MS = 15000;

function lees() {
  try {
    const o = JSON.parse(localStorage.getItem(KEY));
    return o?.id && Array.isArray(o.metingen) ? o : null;
  } catch {
    return null;
  }
}

let opname = lees(); // { id, metingen: [[tijdstip in ms, bpm]] }
let band = null;
let laatstBewaard = 0;
let wachters = [];
let toestand = { status: "uit", hr: null, naam: null, fout: "", ...cijfers() };

function cijfers() {
  const hr = (opname?.metingen || []).map((m) => m[1]);
  return {
    aantal: hr.length,
    gemiddeld: hr.length ? Math.round(hr.reduce((a, b) => a + b, 0) / hr.length) : null,
  };
}

function zet(deel) {
  toestand = { ...toestand, ...deel };
  wachters.forEach((w) => w());
}

function bewaar() {
  laatstBewaard = Date.now();
  try {
    if (opname) localStorage.setItem(KEY, JSON.stringify(opname));
    else localStorage.removeItem(KEY);
  } catch { /* geen opslag: dan alleen in het geheugen */ }
}

export const volgOpname = (w) => { wachters.push(w); return () => { wachters = wachters.filter((x) => x !== w); }; };
export const opnameNu = () => toestand;
export const heeftOpname = () => !!opname?.metingen.length;

function meting(hr) {
  if (!hr) return; // 0 = de band ligt niet goed aan
  const nu = Date.now();
  const laatste = opname.metingen.at(-1);
  if (!laatste || nu - laatste[0] >= STAP_MS) {
    opname.metingen.push([nu, hr]);
    if (nu - laatstBewaard >= BEWAAR_MS) bewaar();
  }
  zet({ status: "aan", hr, ...cijfers() });
}

/** Moet uit een klik komen: de browser laat zelf zien welke banden er zijn. */
export async function koppelBand() {
  zet({ status: "verbinden", fout: "" });
  // Een restje van een vorige keer hoort niet bij de training van nu.
  const vers = opname?.metingen.length && Date.now() - opname.metingen.at(-1)[0] < MAX_MINUTEN * 60000;
  if (!vers) opname = { id: `hr-${Date.now()}`, metingen: [] };
  try {
    band = await connectHeartRate({
      onHeartRate: meting,
      onLost: () => { band = null; bewaar(); zet({ status: "uit", hr: null, fout: "De band is weg. Koppel hem opnieuw, dan gaat de opname verder." }); },
    });
    zet({ status: "aan", naam: band.name });
  } catch (err) {
    // NotFoundError is wat je krijgt als je het keuzevenster zelf sluit.
    zet({ status: "uit", fout: err.name === "NotFoundError" ? "" : `Koppelen lukte niet: ${err.message}` });
  }
}

function stopBand() {
  band?.stop();
  band = null;
}

export function gooiOpnameWeg() {
  stopBand();
  opname = null;
  bewaar();
  zet({ status: "uit", hr: null, fout: "", ...cijfers() });
}

const momentVan = (uur) => (uur < 12 ? "ochtend" : uur < 18 ? "middag" : "avond");

/**
 * Stuurt de opname naar de server. Met `van` en `tot` telt alleen de tijd dat de
 * trainingsklok liep. Lukt het niet, dan blijft de opname staan.
 */
export async function rondOpnameAf({ workoutLogId = null, van, tot } = {}) {
  stopBand();
  bewaar();
  const binnen = opname.metingen.filter(([t]) => (!van || t >= van) && (!tot || t <= tot));
  const metingen = binnen.length ? binnen : opname.metingen;
  const begin = metingen[0][0];
  const start = new Date(begin);
  zet({ status: "bewaren", hr: null, fout: "" });
  try {
    await api.saveKrachtHartslag({
      id: opname.id, workoutLogId, date: toDateStr(start), timeOfDay: momentVan(start.getHours()), startedAt: begin,
      metingen: metingen.map(([t, hr]) => [Math.round((t - begin) / 1000), hr]),
    });
  } catch (err) {
    zet({ status: "uit", fout: `De hartslag is nog niet opgeslagen: ${err.message}` });
    throw err;
  }
  gooiOpnameWeg();
}
