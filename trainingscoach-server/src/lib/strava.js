"use strict";

/**
 * strava.js — everything that talks to the Strava API.
 *
 * Two separate concerns live here:
 *  1. OAuth token lifecycle. Strava access tokens expire after ~6 hours; the
 *     refresh token is long-lived. Every outbound call goes through
 *     getValidAccessToken(), which transparently refreshes when needed.
 *  2. Converting a Strava activity + its streams into the same cardio session
 *     shape the GPX importer produces, so downstream code (charts, TSS, the
 *     coach payload) doesn't care where a session came from.
 */

const { db } = require("../db/db");
const calc = require("./calculations");

const STRAVA_API = "https://www.strava.com/api/v3";
const STRAVA_OAUTH = "https://www.strava.com/oauth";

/* ------------------------------- tokens -------------------------------- */

function getStoredTokens() {
  return db.prepare("SELECT * FROM strava_tokens WHERE id = 1").get();
}

function saveTokens({ access_token, refresh_token, expires_at, athlete, scope }) {
  const existing = getStoredTokens();
  db.prepare(
    `UPDATE strava_tokens
     SET access_token = ?, refresh_token = ?, expires_at = ?,
         athlete_id = ?, athlete_name = ?, connected_at = ?, scope = ?
     WHERE id = 1`
  ).run(
    access_token,
    refresh_token,
    expires_at,
    athlete?.id ?? existing?.athlete_id ?? null,
    athlete ? `${athlete.firstname || ""} ${athlete.lastname || ""}`.trim() : existing?.athlete_name ?? null,
    existing?.connected_at || new Date().toISOString(),
    scope ?? existing?.scope ?? null
  );
}

function isConnected() {
  const t = getStoredTokens();
  return !!(t && t.refresh_token);
}

function connectionStatus() {
  const t = getStoredTokens();
  const hasCredentials = !!(process.env.STRAVA_CLIENT_ID && process.env.STRAVA_CLIENT_SECRET);
  if (!hasCredentials) {
    return { connected: false, configured: false, reason: "STRAVA_CLIENT_ID/STRAVA_CLIENT_SECRET ontbreken in .env" };
  }
  if (!t || !t.refresh_token) {
    return { connected: false, configured: true, reason: "Nog niet gekoppeld — doorloop de autorisatie." };
  }
  return {
    connected: true,
    configured: true,
    athleteName: t.athlete_name,
    athleteId: t.athlete_id,
    connectedAt: t.connected_at,
    // Een koppeling van vóór het uploaden mist dit recht, en bij het koppelen
    // kun je het uitvinken.
    canUpload: String(t.scope || "").includes("activity:write"),
    accessTokenExpiresAt: t.expires_at,
  };
}

function disconnect() {
  db.prepare(
    "UPDATE strava_tokens SET access_token = NULL, refresh_token = NULL, expires_at = NULL, athlete_id = NULL, athlete_name = NULL, connected_at = NULL, scope = NULL WHERE id = 1"
  ).run();
}

function requireCredentials() {
  const clientId = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("STRAVA_CLIENT_ID en STRAVA_CLIENT_SECRET moeten in .env staan.");
  }
  return { clientId, clientSecret };
}

/** Builds the URL the user's browser should visit to authorise the app. */
function buildAuthorizeUrl(redirectUri) {
  const { clientId } = requireCredentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    approval_prompt: "auto",
    // activity:read_all also covers activities the athlete marked private.
    // activity:write is for sending rides from the smart trainer.
    scope: "read,activity:read_all,activity:write",
  });
  return `${STRAVA_OAUTH}/authorize?${params.toString()}`;
}

/** One-time exchange of the ?code= from the OAuth redirect for real tokens. */
async function exchangeCodeForTokens(code, scope) {
  const { clientId, clientSecret } = requireCredentials();
  const res = await fetch(`${STRAVA_OAUTH}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.message || `Strava tokenuitwisseling mislukt (${res.status})`);
  // What was granted, not what was asked: the athlete can untick permissions.
  saveTokens({ ...data, scope: scope || data.scope || "" });
  return data;
}

/**
 * Returns a usable access token, refreshing it first if it's expired or about
 * to be. The 60-second margin avoids a token expiring mid-request.
 */
async function getValidAccessToken() {
  const tokens = getStoredTokens();
  if (!tokens || !tokens.refresh_token) {
    throw new Error("Strava is nog niet gekoppeld.");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (tokens.access_token && tokens.expires_at && tokens.expires_at > nowSec + 60) {
    return tokens.access_token;
  }

  const { clientId, clientSecret } = requireCredentials();
  const res = await fetch(`${STRAVA_OAUTH}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokens.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.message || `Strava tokenvernieuwing mislukt (${res.status})`);
  saveTokens(data);
  return data.access_token;
}

async function stravaGet(path) {
  const token = await getValidAccessToken();
  const res = await fetch(`${STRAVA_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 429) {
    throw new Error("Strava rate limit bereikt — probeer het over een kwartier opnieuw.");
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data?.message || `Strava API gaf status ${res.status} voor ${path}`);
  return data;
}

const fetchActivity = (id) => stravaGet(`/activities/${id}`);

const STREAM_KEYS = ["time", "heartrate", "watts", "cadence", "altitude", "velocity_smooth"];
const fetchStreams = (id) => stravaGet(`/activities/${id}/streams?keys=${STREAM_KEYS.join(",")}&key_by_type=true`);

const fetchRecentActivities = (perPage = 30, page = 1) =>
  stravaGet(`/athlete/activities?per_page=${perPage}&page=${page}`);

/* ---------------------------- conversion ------------------------------- */

/** Strava's sport_type vocabulary -> our cardio types. */
function mapSportType(sportType) {
  const s = String(sportType || "").toLowerCase();
  if (s.includes("weighttraining") || s.includes("workout") || s.includes("crossfit")) return "Anders";
  if (s.includes("run")) return "Hardlopen";
  if (s.includes("ride") || s.includes("bike") || s.includes("cycl")) return "Fietsen";
  if (s.includes("swim")) return "Zwemmen";
  if (s.includes("walk") || s.includes("hike")) return "Wandelen";
  return "Anders";
}

/* ------------------------------ materiaal ------------------------------ */

/**
 * De fiets (of schoen) die aan deze activiteit hangt.
 *
 * De gedetailleerde activiteit draagt een `gear`-object met de naam; de
 * samenvatting uit de lijst alleen een `gear_id`. Allebei worden gelezen, want
 * de sync haalt de details wel op maar een toekomstige snellere route
 * misschien niet.
 */
function gearOf(activity) {
  const id = activity?.gear_id || activity?.gear?.id || null;
  if (!id) return { gear_id: null, gear_name: null };
  const name = activity?.gear?.nickname || activity?.gear?.name || null;
  return { gear_id: id, gear_name: name };
}

/** Onthoudt dat deze fiets bestaat, zonder een al gelegde koppeling te wissen. */
function rememberGear(gearId, gearName) {
  if (!gearId) return;
  try {
    db.prepare(
      `INSERT INTO strava_gear (id, name) VALUES (?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = COALESCE(excluded.name, strava_gear.name),
         updated_at = datetime('now')`
    ).run(gearId, gearName || null);
  } catch {
    // Een ontbrekende tabel (oude database, test zonder schema) mag een import
    // niet laten mislukken: zonder koppeling valt alles terug op het sporttype.
  }
}

/** De fiets die de sporter aan dit Strava-materiaal heeft gehangen, of null. */
function subTypeForGear(gearId) {
  if (!gearId) return null;
  try {
    const row = db.prepare("SELECT sub_type FROM strava_gear WHERE id = ?").get(gearId);
    return row?.sub_type || null;
  } catch {
    return null;
  }
}

/**
 * Vult het materiaal aan op sessies die het nog niet hebben.
 *
 * Nodig omdat een rit uit het CSV-archief nooit langs de API is geweest en dus
 * geen fiets draagt — terwijl diezelfde rit in Strava wél een fiets heeft. De
 * volledige herimport zou dat ook oplossen, maar die kost twee aanroepen per
 * rit; voor een archief van honderden ritten is dat een dag wachten op
 * Strava's limiet.
 *
 * Dit is de goedkope weg: de activiteitenlijst draagt `gear_id` al mee, 200
 * per aanroep. Drie aanroepen dekken een heel seizoen.
 *
 * Koppelen gebeurt op dezelfde manier als bij een dubbele import: zelfde dag,
 * zelfde sport, afstand en duur binnen 5%. Wat niet eenduidig te matchen is
 * blijft leeg — een fiets onder de verkeerde rit hangen is erger dan geen
 * fiets.
 *
 * `haalActiviteiten` is injecteerbaar zodat dit te testen is zonder Strava:
 * binnen de module verwijst een directe aanroep niet naar `module.exports`,
 * dus een stub daarop zou stilletjes genegeerd worden.
 *
 * @returns {{bekeken:number, gekoppeld:number, zonderMatch:number, paginas:number}}
 */
async function backfillGear({ maxPaginas = 3, perPagina = 200, haalActiviteiten = fetchRecentActivities } = {}) {
  const namen = new Map(db.prepare("SELECT id, name FROM strava_gear").all().map((g) => [g.id, g.name]));
  const zetGear = db.prepare("UPDATE cardio_logs SET gear_id = ?, gear_name = ? WHERE id = ?");

  let bekeken = 0;
  let gekoppeld = 0;
  let zonderMatch = 0;
  let paginas = 0;

  for (let pagina = 1; pagina <= maxPaginas; pagina += 1) {
    const activiteiten = await haalActiviteiten(perPagina, pagina);
    paginas += 1;
    if (!Array.isArray(activiteiten) || activiteiten.length === 0) break;

    for (const a of activiteiten) {
      if (!a.gear_id) continue;
      bekeken += 1;
      const kandidaat = {
        date: (a.start_date_local || a.start_date || "").slice(0, 10),
        type: mapSportType(a.sport_type || a.type),
        distance_km: a.distance ? Math.round((a.distance / 1000) * 100) / 100 : null,
        duration_min: a.moving_time ? Math.round((a.moving_time / 60) * 10) / 10 : null,
      };
      // Alleen sessies die nog niets hebben: een al ingevulde fiets is of
      // gemeten of met de hand gezet, en die overschrijven we niet.
      const rij = db
        .prepare("SELECT * FROM cardio_logs WHERE date = ? AND type = ? AND gear_id IS NULL")
        .all(kandidaat.date, kandidaat.type)
        .find(
          (r) =>
            withinTolerance(r.distance_km, kandidaat.distance_km, 0.05) &&
            withinTolerance(r.duration_min, kandidaat.duration_min, 0.05)
        );
      if (!rij) {
        zonderMatch += 1;
        continue;
      }
      rememberGear(a.gear_id, namen.get(a.gear_id) || null);
      zetGear.run(a.gear_id, namen.get(a.gear_id) || null, rij.id);
      gekoppeld += 1;
    }

    if (activiteiten.length < perPagina) break; // einde van de lijst
  }

  return { bekeken, gekoppeld, zonderMatch, paginas };
}

/** 1 als Strava het vermogen schatte, 0 als een vermogensmeter het mat, null als het onbekend is. */
function vermogenGeschat(activity) {
  if (!activity.average_watts || typeof activity.device_watts !== "boolean") return null;
  return activity.device_watts ? 0 : 1;
}

/**
 * Vraagt één keer voor alle bestaande ritten na of hun vermogen geschat is.
 *
 * De activiteitenlijst zegt het al, 200 per aanroep. Een rit uit een archief
 * wordt gezocht op dag, sport, afstand en duur; past er niet precies één, dan
 * blijft hij onbekend. Lukt een aanroep niet, dan gaat een volgende keer verder.
 *
 * @returns {number} hoeveel ritten zijn aangevuld
 */
async function vulVermogenBron({ maxPaginas = 10, perPagina = 200, haalActiviteiten = fetchRecentActivities } = {}) {
  if (getStoredTokens()?.vermogen_bron_at) return 0;
  const zet = db.prepare("UPDATE cardio_logs SET power_estimated = ? WHERE id = ?");
  const opId = db.prepare("SELECT id, power_estimated FROM cardio_logs WHERE id = ?");
  const opDag = db.prepare(
    `SELECT * FROM cardio_logs WHERE date = ? AND type = ? AND avg_power IS NOT NULL
       AND power_estimated IS NULL AND source != ? AND id NOT LIKE 'strava-%'`
  );
  let aangevuld = 0;
  for (let pagina = 1; pagina <= maxPaginas; pagina += 1) {
    const activiteiten = await haalActiviteiten(perPagina, pagina);
    for (const a of activiteiten) {
      const geschat = vermogenGeschat(a);
      if (geschat === null) continue;
      let rij = opId.get(`strava-${a.id}`);
      if (!rij) {
        const passend = opDag
          .all((a.start_date_local || a.start_date || "").slice(0, 10), mapSportType(a.sport_type || a.type), TRAINER_SOURCE)
          .filter((r) => r.distance_km && r.duration_min &&
            withinTolerance(r.distance_km, (a.distance || 0) / 1000, 0.05) &&
            withinTolerance(r.duration_min, (a.moving_time || 0) / 60, 0.05));
        rij = passend.length === 1 ? passend[0] : null;
      }
      if (!rij || rij.power_estimated !== null) continue;
      zet.run(geschat, rij.id);
      aangevuld += 1;
    }
    if (activiteiten.length < perPagina) break;
  }
  db.prepare("UPDATE strava_tokens SET vermogen_bron_at = datetime('now') WHERE id = 1").run();
  return aangevuld;
}

/** Alle bekende fietsen en schoenen van de atleet, rechtstreeks van Strava. */
const fetchAthleteGear = async () => {
  const me = await stravaGet("/athlete");
  return [...(me?.bikes || []), ...(me?.shoes || [])].map((g) => ({
    id: g.id,
    name: g.nickname || g.name || g.id,
    afstandKm: g.distance ? Math.round(g.distance / 1000) : null,
    primair: !!g.primary,
  }));
};

/**
 * Hoe de sporter zijn Garmin-profielen gebruikt.
 *
 * Niet af te leiden uit de gegevens, dus het is een instelling. Zie de
 * toelichting bij de kolom in schema.sql.
 */
function sportTypeMeaning() {
  try {
    return db.prepare("SELECT strava_sport_type_means AS m FROM profile WHERE id = 1").get()?.m || "fiets";
  } catch {
    return "fiets";
  }
}

/**
 * Strava's sport_type -> welke fiets.
 *
 * Alleen in de stand 'fiets', waarin het profiel zegt waar je op zat. In de
 * stand 'ondergrond' zegt het sporttype iets heel anders en komt de fiets uit
 * de koppeling met je Strava-materiaal.
 *
 * Een kale "Ride" levert ook hier niets op: dat is het type dat blijft staan
 * als je niets kiest.
 */
function mapSubType(sportType, meaning = sportTypeMeaning()) {
  if (meaning !== "fiets") return null;
  const s = String(sportType || "").toLowerCase();
  if (s.includes("mountainbike")) return "mtb";
  if (s.includes("gravel")) return "gravel";
  if (s.includes("ebike") || s.includes("e-bike")) return "ebike";
  if (s.includes("virtualride")) return "indoor";
  return null;
}

/**
 * Strava's sport_type -> waar je reed.
 *
 * In de stand 'fiets' bijna nooit: alleen een virtuele sessie is met
 * zekerheid binnen. "MountainBikeRide" zegt dan welke fiets, niet waar — wie
 * zijn mountainbike 's winters op de weg gebruikt logt dat net zo goed als
 * MountainBikeRide, en daar "bos" uit concluderen is precies de gok die dit
 * veld moet vermijden.
 *
 * In de stand 'ondergrond' is het omgekeerd: dan heeft de sporter het profiel
 * juist op het parcours gekozen, en betekent MountainBikeRide wél het bos.
 */
function mapSurface(sportType, meaning = sportTypeMeaning()) {
  const s = String(sportType || "").toLowerCase();
  if (s.includes("virtual") || s.includes("treadmill")) return "binnen";
  if (meaning !== "ondergrond") return null;
  if (s.includes("mountainbike") || s.includes("trail")) return "onverhard";
  if (s.includes("gravel")) return "gemengd";
  if (s.includes("ride") || s.includes("run")) return "asfalt";
  return null;
}

/** True for activity types that aren't cardio and shouldn't be auto-imported. */
function isStrengthActivity(sportType) {
  const s = String(sportType || "").toLowerCase();
  return s.includes("weighttraining") || s.includes("crossfit");
}

function timeOfDayFromIso(iso) {
  const hour = new Date(iso).getHours();
  if (hour < 12) return "ochtend";
  if (hour < 18) return "middag";
  return "avond";
}

function averageOf(values) {
  const clean = values.filter((v) => v !== null && v !== undefined && !isNaN(v));
  if (!clean.length) return null;
  return clean.reduce((a, b) => a + b, 0) / clean.length;
}

/**
 * Buckets the per-second streams into the same shape the GPX importer
 * produces, so the session-detail chart and the coach payload work
 * identically regardless of source.
 *
 * Resolution matters more than it looks: with buckets that are too wide, an
 * interval session averages out to a flat line (a 2-minute bucket over
 * 1-on/1-off intervals shows the mean, hiding the structure entirely). So we
 * aim for ~30-second buckets on short sessions, widening only when a long
 * ride would otherwise produce hundreds of points.
 */
function bucketCountFor(totalSeconds) {
  const TARGET_BUCKET_SECONDS = 30;
  const MAX_BUCKETS = 60; // keeps the coach payload and chart manageable
  const MIN_BUCKETS = 4;
  const byResolution = Math.round(totalSeconds / TARGET_BUCKET_SECONDS);
  return Math.max(MIN_BUCKETS, Math.min(MAX_BUCKETS, byResolution));
}

function buildProfile(streams, durationMinutes) {
  const time = streams?.time?.data;
  if (!Array.isArray(time) || time.length < 2) return null;

  const hr = streams?.heartrate?.data || [];
  const watts = streams?.watts?.data || [];
  const cadence = streams?.cadence?.data || [];
  const altitude = streams?.altitude?.data || [];
  const velocity = streams?.velocity_smooth?.data || []; // m/s

  const totalSec = time[time.length - 1];
  if (!totalSec) return null;

  const numBuckets = bucketCountFor(totalSec);
  const bucketSec = totalSec / numBuckets;

  const profile = [];
  for (let b = 0; b < numBuckets; b++) {
    const start = b * bucketSec;
    const end = (b + 1) * bucketSec;
    const idx = [];
    for (let i = 0; i < time.length; i++) {
      if (time[i] >= start && time[i] < end) idx.push(i);
    }
    const pick = (arr) => idx.map((i) => arr[i]).filter((v) => v !== null && v !== undefined);

    const avgSpeedMs = averageOf(pick(velocity));
    const avgHr = averageOf(pick(hr));
    const avgW = averageOf(pick(watts));
    const avgCad = averageOf(pick(cadence));
    const avgAlt = averageOf(pick(altitude));

    profile.push({
      tMin: Math.round((start / 60) * 10) / 10,
      gemHartslag: avgHr !== null ? Math.round(avgHr) : null,
      gemSnelheidKmu: avgSpeedMs !== null ? Math.round(avgSpeedMs * 3.6 * 10) / 10 : null,
      gemVermogen: avgW !== null ? Math.round(avgW) : null,
      gemCadans: avgCad !== null ? Math.round(avgCad) : null,
      hoogte: avgAlt !== null ? Math.round(avgAlt) : null,
    });
  }
  return profile;
}

/**
 * Converts a Strava activity (+ optional streams) into our cardio session
 * shape. Summary fields come straight from Strava rather than being
 * recomputed, so the numbers match what the athlete sees in the Strava app.
 */
function stravaToSession(activity, streams) {
  const gear = gearOf(activity);
  const meaning = sportTypeMeaning();
  // Ook een fiets zonder koppeling wordt onthouden: alleen zo kan de interface
  // hem aanbieden om er één keer een ondergrond aan te hangen.
  rememberGear(gear.gear_id, gear.gear_name);

  const movingMin = activity.moving_time ? Math.round((activity.moving_time / 60) * 10) / 10 : null;
  const elapsedMin = activity.elapsed_time ? Math.round((activity.elapsed_time / 60) * 10) / 10 : null;

  let profile = null;
  let normalizedPower = activity.weighted_average_watts ?? null;

  if (streams) {
    profile = buildProfile(streams, movingMin || elapsedMin || 0);

    // Strava only reports weighted_average_watts for some activities; when it's
    // missing we can derive it ourselves from the power stream.
    if (normalizedPower === null && Array.isArray(streams?.watts?.data) && Array.isArray(streams?.time?.data)) {
      const points = streams.time.data.map((t, i) => ({ tSec: t, power: streams.watts.data[i] }));
      normalizedPower = calc.computeNormalizedPower(points);
    }
  }

  // Derived analysis data, computed here while we still have the raw streams.
  // Only the compact results are stored; the per-second series is discarded.
  let hrHistogram = null;
  let powerHistogram = null;
  let powerCurve = null;
  if (streams?.time?.data) {
    const t = streams.time.data;
    if (streams.heartrate?.data) hrHistogram = calc.computeHistogram(t, streams.heartrate.data, 1);
    if (streams.watts?.data) {
      powerHistogram = calc.computeHistogram(t, streams.watts.data, 5); // 5 W bins
      powerCurve = calc.computePowerCurve(t, streams.watts.data);
    }
  }

  return {
    id: `strava-${activity.id}`,
    date: (activity.start_date_local || activity.start_date || "").slice(0, 10),
    timeOfDay: timeOfDayFromIso(activity.start_date_local || activity.start_date),
    // start_date is UTC; start_date_local doet alsof en zou uren verschuiven.
    started_at: Date.parse(activity.start_date) || null,
    type: mapSportType(activity.sport_type || activity.type),
    // Sporttype eerst, fiets als vangnet — en dat is bewust andersom dan het
    // op het eerste gezicht lijkt.
    //
    // Een expliciet sporttype (MountainBikeRide, GravelRide, VirtualRide) is
    // een keuze die per activiteit is gemaakt. Wie met een Garmin rijdt kiest
    // dat profiel voor hij wegrijdt, en het reist via sport/sub_sport in het
    // FIT-bestand mee naar Strava.
    //
    // De fiets in Strava is óók per activiteit, maar is veel vaker blijven
    // staan op de standaardfiets: Garmin stuurt zijn eigen materiaal niet mee,
    // dus Strava vult zelf iets in. Zou de koppeling voorgaan, dan overschreef
    // een standaardfiets een sporttype dat wél klopte — en kreeg elke
    // mountainbikerit het label van de racefiets.
    //
    // Dus: zegt het sporttype welke fiets het was, dan is dat het antwoord.
    // Zegt het alleen "Ride", dan vult de koppeling de leegte.
    sub_type: mapSubType(activity.sport_type || activity.type, meaning) || subTypeForGear(gear.gear_id),
    surface: mapSurface(activity.sport_type || activity.type, meaning),
    gear_id: gear.gear_id,
    gear_name: gear.gear_name,
    route_polyline: activity.map?.summary_polyline || null,
    duration_min: movingMin,
    total_duration_min: elapsedMin,
    distance_km: activity.distance ? Math.round((activity.distance / 1000) * 100) / 100 : null,
    avg_hr: activity.average_heartrate ? Math.round(activity.average_heartrate) : null,
    max_hr: activity.max_heartrate ? Math.round(activity.max_heartrate) : null,
    avg_power: activity.average_watts ? Math.round(activity.average_watts) : null,
    power_estimated: vermogenGeschat(activity),
    max_power: activity.max_watts ? Math.round(activity.max_watts) : null,
    weighted_avg_power: normalizedPower !== null ? Math.round(normalizedPower) : null,
    avg_cadence: activity.average_cadence ? Math.round(activity.average_cadence) : null,
    max_cadence: null, // not provided in Strava's activity summary
    elevation_gain_m: activity.total_elevation_gain ? Math.round(activity.total_elevation_gain) : null,
    elevation_loss_m: null, // Strava reports gain only
    pace: null,
    calories: activity.calories ? Math.round(activity.calories) : null,
    notes: activity.name || "",
    profile,
    hr_histogram: hrHistogram,
    power_histogram: powerHistogram,
    power_curve: powerCurve,
  };
}

/* --------------------------- deduplication ----------------------------- */

/**
 * Bump this whenever we start deriving something new from the raw streams.
 * Activities imported under an older version are then re-fetched by the sync
 * rather than skipped, so the new analysis is backfilled automatically.
 *
 *   1 — heart-rate/power histograms and the mean-maximal-power curve
 *   2 — welke fiets eronder zat (gear_id/gear_name), en daarmee de ondergrond
 */
const ANALYSIS_VERSION = 2;

/**
 * True when this activity is already stored AND was processed by the current
 * analysis generation. An activity imported before a new derived metric existed
 * reports false, so it gets re-fetched instead of silently staying incomplete.
 */
function wasImported(stravaActivityId) {
  const row = db
    .prepare("SELECT analysis_version FROM strava_imported_activities WHERE strava_activity_id = ?")
    .get(stravaActivityId);
  return !!row && row.analysis_version >= ANALYSIS_VERSION;
}

/** Activities that are stored but predate the current analysis generation. */
function findOutdatedImports() {
  return db
    .prepare("SELECT strava_activity_id FROM strava_imported_activities WHERE analysis_version < ?")
    .all(ANALYSIS_VERSION)
    .map((r) => r.strava_activity_id);
}

const markImported = (stravaActivityId, cardioLogId) =>
  db
    .prepare(
      "INSERT OR REPLACE INTO strava_imported_activities (strava_activity_id, cardio_log_id, analysis_version) VALUES (?, ?, ?)"
    )
    .run(stravaActivityId, cardioLogId, ANALYSIS_VERSION);

/** True when two optional numbers are both absent, or both present and within tolerance. */
function withinTolerance(a, b, fraction) {
  if (a === null || a === undefined || b === null || b === undefined) return true; // unknown -> don't block a match
  if (a === 0 && b === 0) return true;
  const larger = Math.max(Math.abs(a), Math.abs(b));
  if (larger === 0) return true;
  return Math.abs(a - b) / larger <= fraction;
}

/** De bron van ritten die in de app zelf op de slimme trainer zijn gereden. */
const TRAINER_SOURCE = "trainer";

/** De trainerrit die wij zelf als deze activiteit naar Strava stuurden, of null. */
function findUploadedRide(activity) {
  // Ook op upload_id en external_id: de webhook kan er eerder zijn dan het
  // antwoord op onze upload, en dan kennen we het activiteitnummer nog niet.
  const externalId = String(activity.external_id || "").replace(/\.tcx(\.gz)?$/, "");
  return (
    db
      .prepare(
        `SELECT c.* FROM strava_uploads u JOIN cardio_logs c ON c.id = u.cardio_log_id
         WHERE u.activity_id = ? OR u.upload_id = ? OR u.cardio_log_id = ?`
      )
      .get(activity.id, String(activity.upload_id || ""), externalId) || null
  );
}

/**
 * De trainerrit die dezelfde training is als deze Strava-activiteit, of null.
 *
 * Alleen als de activiteit aantoonbaar binnen was. Een horloge loopt door als
 * je even stilstaat, dus de duur mag alles zijn tussen de fietstijd en de
 * totale tijd van de trainerrit.
 */
function findTrainerRide(session, activity) {
  if (session.type !== "Fietsen" || !session.duration_min) return null;
  const binnen = activity.trainer === true || session.surface === "binnen" || !session.distance_km;
  if (!binnen) return null;
  return (
    db
      .prepare("SELECT * FROM cardio_logs WHERE date = ? AND source = ?")
      .all(session.date, TRAINER_SOURCE)
      .find(
        (row) =>
          session.duration_min >= row.duration_min * 0.95 &&
          session.duration_min <= Math.max(row.total_duration_min || 0, row.duration_min) * 1.05
      ) || null
  );
}

/**
 * Finds a session already in the database that describes the same workout as
 * `session`, even though it arrived from a different source (CSV bulk import
 * or GPX upload) and therefore carries a different id.
 *
 * Without this, syncing Strava after having imported the Strava CSV archive
 * silently duplicates every ride: one workout, two rows, and every weekly
 * total counted twice.
 *
 * Matching is deliberately conservative — same day, same sport, and both
 * distance and duration within 5% — so two genuinely different rides on the
 * same day aren't collapsed into one.
 */
function findExistingSimilarSession(session, excludeId = null) {
  const candidates = db
    .prepare("SELECT * FROM cardio_logs WHERE date = ? AND type = ?")
    .all(session.date, session.type)
    // Trainerritten hebben geen afstand, en "onbekend" telt hieronder als een
    // match: een buitenrit van dezelfde duur zou de trainerrit dan wissen. Die
    // vergelijking loopt daarom apart, via findTrainerRide.
    .filter((row) => row.id !== excludeId && row.id !== session.id && row.source !== TRAINER_SOURCE);

  return (
    candidates.find(
      (row) =>
        withinTolerance(row.distance_km, session.distance_km, 0.05) &&
        withinTolerance(row.duration_min, session.duration_min, 0.05)
    ) || null
  );
}

module.exports = {
  // connection
  isConnected,
  connectionStatus,
  disconnect,
  buildAuthorizeUrl,
  exchangeCodeForTokens,
  getValidAccessToken,
  // api
  fetchActivity,
  fetchStreams,
  fetchRecentActivities,
  // conversion
  stravaToSession,
  mapSportType,
  mapSubType,
  mapSurface,
  sportTypeMeaning,
  gearOf,
  rememberGear,
  subTypeForGear,
  fetchAthleteGear,
  backfillGear,
  vulVermogenBron,
  isStrengthActivity,
  buildProfile,
  bucketCountFor,
  // dedup
  wasImported,
  markImported,
  findOutdatedImports,
  ANALYSIS_VERSION,
  findExistingSimilarSession,
  findTrainerRide,
  findUploadedRide,
  TRAINER_SOURCE,
  withinTolerance,
};
