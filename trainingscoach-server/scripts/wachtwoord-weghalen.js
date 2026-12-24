"use strict";
/**
 * Wachtwoord vergeten? Dit haalt het weg, zodat je in de app een nieuw kunt
 * kiezen. Je gegevens blijven staan.
 *
 *   docker exec trainingscoach node scripts/wachtwoord-weghalen.js
 */
const { initSchema } = require("../src/db/db");
initSchema();
require("../src/lib/slot").haalWeg();
console.log("Het wachtwoord is weg. Stel in de app een nieuw in bij Instellingen, Schema en profiel.");
