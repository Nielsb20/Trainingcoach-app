"use strict";
/**
 * Een trainerrit naar Strava sturen.
 *
 * Wat hier misgaat zie je pas op Strava zelf: een rit die er dubbel op staat,
 * of die via de synchronisatie als tweede rit in de app terugkomt.
 */
const assert = require("node:assert");
const { gunzipSync } = require("node:zlib");
process.env.DATA_DIR = "/tmp/strava-upload-test";
process.env.PORT = "3997";
process.env.STRAVA_CLIENT_ID = "1";
process.env.STRAVA_CLIENT_SECRET = "s";
require("node:fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });

const { db, initSchema } = require("../db/db");
initSchema();
const calc = require("../lib/calculations");
const strava = require("../lib/strava");
const { uploadRide, pendingUploads } = require("../lib/stravaUpload");
const { importActivity } = require("./strava");

const URL_ = "http://127.0.0.1:3997/api";
const post = (path, body) =>
  fetch(URL_ + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
const startedAt = Date.now() - 3600000;
const samples = Array.from({ length: 601 }, (_, t) => [t, t === 5 ? null : 200, 90, t < 300 ? null : 140]);
const save = (id, extra) =>
  post("/cardio-logs/trainerrit", { id, date: calc.todayStr(), name: "Duurrit & <rust>", samples, totalSeconds: 700, startedAt, ...extra });
const rij = (id) => db.prepare("SELECT * FROM strava_uploads WHERE cardio_log_id = ?").get(id);

// Alleen Strava is nep. Elk antwoord wordt één keer gebruikt, op volgorde.
const real = global.fetch;
let calls = [];
let answers = [];
global.fetch = async (url, options = {}) => {
  if (!String(url).includes("strava.com")) return real(url, options);
  calls.push({ url: String(url), options });
  const [status, body] = answers.shift() || [500, { message: "geen antwoord klaargezet" }];
  return new Response(JSON.stringify(body), { status });
};
const straks = (...list) => { calls = []; answers = list; };
const upload = (id) => uploadRide(id, { pollMs: 1 });

(async () => {
  require("../server");
  await new Promise((r) => setTimeout(r, 400));
  await save("rit-1");

  console.log("toestemming");
  db.prepare("UPDATE strava_tokens SET access_token='x', refresh_token='y', expires_at=9999999999 WHERE id=1").run();
  assert.strictEqual(strava.connectionStatus().canUpload, false, "een oude koppeling heeft het recht niet");
  straks();
  assert.strictEqual((await post("/strava/uploads/rit-1")).status, 400);
  assert.strictEqual(calls.length, 0);
  straks([200, { access_token: "x", refresh_token: "y", expires_at: 9999999999, athlete: { id: 1 } }]);
  await real(`${URL_}/strava/callback?code=c&scope=read,activity:write,activity:read_all`);
  assert.strictEqual(strava.connectionStatus().canUpload, true);
  assert.ok(strava.buildAuthorizeUrl("http://x").includes("activity%3Awrite"));
  console.log("  ok  pas na opnieuw koppelen, op basis van wat er echt is toegestaan");

  console.log("\nde upload");
  straks([201, { id: 55, id_str: "55", error: null, activity_id: null }], [200, { id: 55, activity_id: null }], [200, { id: 55, activity_id: 900 }]);
  const [een, twee] = await Promise.all([upload("rit-1"), upload("rit-1")]);
  assert.deepStrictEqual([een.activityId, twee.activityId], [900, 900]);
  assert.strictEqual(calls.filter((c) => c.options.method === "POST").length, 1, "twee keer klikken is één upload");
  const form = calls[0].options.body;
  assert.strictEqual(calls[0].options.headers.Authorization, "Bearer x");
  assert.strictEqual(form.get("data_type"), "tcx.gz");
  assert.strictEqual(form.get("external_id"), "rit-1");
  assert.strictEqual(form.get("trainer"), "1");
  assert.strictEqual(form.get("name"), "Duurrit & <rust>");
  const tcx = gunzipSync(Buffer.from(await form.get("file").arrayBuffer())).toString();
  assert.strictEqual(tcx.match(/<Trackpoint>/g).length, 601);
  assert.strictEqual(tcx.match(/<ns3:Watts>200</g).length, 600, "een ontbrekende meting is geen 0 watt");
  assert.strictEqual(tcx.match(/<HeartRateBpm>/g).length, 301);
  assert.ok(tcx.includes(`<Id>${new Date(startedAt).toISOString()}</Id>`));
  assert.ok(tcx.includes("<TotalTimeSeconds>600</TotalTimeSeconds>"));
  assert.strictEqual(rij("rit-1").tcx_gz, null, "het bestand is niet meer nodig");
  assert.deepStrictEqual(pendingUploads(), []);
  straks();
  assert.strictEqual((await upload("rit-1")).activityId, 900);
  assert.strictEqual(calls.length, 0, "wat er al staat gaat niet nog eens");
  console.log("  ok  één bestand met vermogen, cadans en hartslag, en één keer");

  console.log("\nde rit komt niet dubbel terug");
  const activity = { id: 900, sport_type: "Ride", start_date_local: "2020-01-01T10:00:00Z", moving_time: 5, distance: 9000 };
  assert.ok(strava.wasImported(900));
  straks([200, activity], [200, {}]);
  assert.ok((await importActivity(900, { force: true })).skipped, "een hernoemde activiteit");
  // De webhook was sneller dan het antwoord op de upload.
  await save("rit-2");
  straks([200, { ...activity, id: 901, external_id: "rit-2.tcx.gz" }], [200, {}]);
  assert.ok((await importActivity(901)).skipped, "herkend aan external_id");
  assert.strictEqual(db.prepare("SELECT COUNT(*) n FROM cardio_logs").get().n, 2);
  console.log("  ok  ook niet als Strava eerder belt dan antwoordt");

  console.log("\nals het misgaat");
  straks([500, { message: "stuk" }]);
  await assert.rejects(upload("rit-2"), /stuk/);
  assert.strictEqual(pendingUploads()[0].fout, "stuk");
  straks([201, { id_str: "56", activity_id: null }], [503, { message: "even weg" }]);
  await assert.rejects(upload("rit-2"), /even weg/);
  straks([200, { id_str: "56", activity_id: 902 }]);
  assert.strictEqual((await upload("rit-2")).activityId, 902);
  assert.strictEqual(calls[0].options.method, undefined, "Strava had het bestand al: alleen navragen");
  console.log("  ok  opnieuw proberen stuurt het bestand niet twee keer");

  await save("rit-3");
  straks([201, { id_str: "57", activity_id: null }], [200, { id_str: "57", error: "rit-3.tcx.gz duplicate of <a href='/activities/903'>Rit</a>" }]);
  assert.strictEqual((await upload("rit-3")).activityId, 903);
  await save("rit-4");
  straks([201, { id_str: "58", activity_id: null }], [200, { id_str: "58", error: "The file is <b>malformed</b>" }]);
  await assert.rejects(upload("rit-4"), /The file is malformed/);
  assert.ok(rij("rit-4").tcx_gz && !rij("rit-4").upload_id, "een volgende poging stuurt het bestand opnieuw");
  console.log("  ok  een dubbele telt als geslaagd, een afgekeurd bestand niet");

  await save("rit-5", { startedAt: undefined });
  assert.strictEqual(rij("rit-5"), undefined);
  assert.strictEqual((await real(`${URL_}/cardio-logs/rit-4`, { method: "DELETE" })).status, 204);
  assert.deepStrictEqual(pendingUploads(), []);
  console.log("  ok  verwijderde ritten en ritten zonder starttijd staan niet in de lijst");

  console.log("\nAlle tests voor uploaden naar Strava geslaagd.");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
