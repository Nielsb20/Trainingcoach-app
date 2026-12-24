"use strict";
/**
 * Het slot, door de echte server heen: alles dicht wat dicht hoort, en open wat
 * van buiten bereikbaar moet blijven.
 */
const assert = require("node:assert");
const fs = require("node:fs");

const DATA_DIR = "/tmp/slot-selftest";
fs.rmSync(DATA_DIR, { recursive: true, force: true });
process.env.DATA_DIR = DATA_DIR;
process.env.PORT = "3978";
require("../server");
const { db } = require("../db/db");
const { buildBackup } = require("../lib/backup");

const vraag = async (methode, pad, { body, cookie, sleutel } = {}) => {
  const res = await fetch(`http://127.0.0.1:3978/api${pad}`, {
    method: methode,
    headers: { "Content-Type": "application/json", ...(cookie && { cookie }), ...(sleutel && { "x-app-sleutel": sleutel }) },
    body: body && JSON.stringify(body),
  });
  const tekst = await res.text();
  return { status: res.status, tekst, cookie: res.headers.get("set-cookie")?.split(";")[0], ruw: res.headers.get("set-cookie") };
};

(async () => {
  assert.strictEqual((await vraag("GET", "/schema")).status, 200);
  console.log("  ok  zonder wachtwoord werkt alles zoals het was");

  assert.strictEqual((await vraag("PUT", "/slot/wachtwoord", { body: { nieuw: "kort" } })).status, 400);
  const gezet = await vraag("PUT", "/slot/wachtwoord", { body: { nieuw: "fietsen-op-zondag" } });
  assert.strictEqual(gezet.status, 200);
  assert.match(gezet.ruw, /HttpOnly/);
  assert.match(gezet.ruw, /SameSite=Lax/);
  assert.strictEqual((await vraag("GET", "/schema", { cookie: gezet.cookie })).status, 200);
  console.log("  ok  het apparaat waarop je het instelt blijft open");

  for (const [m, p] of [["GET", "/schema"], ["GET", "/SCHEMA/"], ["GET", "/export"], ["POST", "/import"], ["DELETE", "/cardio-logs/x"],
    ["GET", "/strava/status"], ["GET", "/strava/webhook/../status"], ["PUT", "/slot/wachtwoord"], ["POST", "/slot/weghalen"], ["GET", "/bestaat-niet"]]) {
    assert.strictEqual((await vraag(m, p)).status, 401, `${m} ${p} hoort dicht te zijn`);
  }
  assert.strictEqual((await vraag("GET", "/schema", { cookie: "tc_slot=onzin" })).status, 401);
  console.log("  ok  een ander apparaat komt nergens bij");

  assert.strictEqual((await vraag("GET", "/health")).status, 200);
  assert.strictEqual((await vraag("POST", "/strava/webhook", { body: {} })).status, 200);
  console.log("  ok  Strava en de statuscontrole komen er nog door");

  const sleutel = fs.readFileSync(`${DATA_DIR}/app-sleutel`, "utf8").trim();
  assert.strictEqual((await vraag("POST", "/wellness/bulk", { sleutel, body: { entries: [{ date: "2026-12-01", restingHr: 48 }] } })).status < 300, true);
  assert.strictEqual((await vraag("GET", "/schema", { sleutel: "onzin" })).status, 401);
  console.log("  ok  het Garmin-script komt binnen met zijn sleutel");

  const inhoud = JSON.stringify(buildBackup());
  assert.ok(!inhoud.includes("app_slot") && !inhoud.includes(sleutel));
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM app_slot").get()).includes("fietsen-op-zondag"));
  console.log("  ok  het wachtwoord staat nergens leesbaar");

  const open = await vraag("POST", "/slot/open", { body: { wachtwoord: "fietsen-op-zondag" } });
  assert.strictEqual((await vraag("GET", "/schema", { cookie: open.cookie })).status, 200);
  assert.strictEqual((await vraag("POST", "/slot/dicht", { cookie: open.cookie })).status, 204);
  assert.strictEqual((await vraag("GET", "/schema", { cookie: open.cookie })).status, 401);
  console.log("  ok  ontgrendelen en weer op slot zetten");

  assert.strictEqual((await vraag("PUT", "/slot/wachtwoord", { cookie: gezet.cookie, body: { nieuw: "iets-heel-anders", huidig: "fout" } })).status, 403);
  const anders = await vraag("PUT", "/slot/wachtwoord", { cookie: gezet.cookie, body: { nieuw: "iets-heel-anders", huidig: "fietsen-op-zondag" } });
  assert.strictEqual(anders.status, 200);
  assert.strictEqual((await vraag("GET", "/schema", { cookie: gezet.cookie })).status, 401);
  console.log("  ok  wijzigen vraagt het oude wachtwoord en sluit andere apparaten af");

  let laatste;
  for (let i = 0; i < 11; i++) laatste = await vraag("POST", "/slot/open", { body: { wachtwoord: "gok" + i } });
  assert.strictEqual(laatste.status, 429);
  assert.strictEqual((await vraag("GET", "/schema", { cookie: anders.cookie })).status, 200);
  console.log("  ok  raden stopt na tien pogingen, en jij kunt gewoon door");

  require("node:child_process").execFileSync("node", ["scripts/wachtwoord-weghalen.js"], { env: process.env });
  assert.strictEqual((await vraag("GET", "/schema")).status, 200);
  console.log("  ok  wachtwoord vergeten: het script haalt het weg");

  console.log("\nAlle tests voor het slot geslaagd.");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
