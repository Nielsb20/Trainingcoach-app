"use strict";

const express = require("express");
const calc = require("../lib/calculations");
const { weekterugblik, oordeelId } = require("../lib/weekterugblik");
const { bewaardOordeel, vraagOordeel } = require("../lib/sessieOordeel");

const router = express.Router();
const isDatum = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d + "T12:00:00"));

const OPDRACHT =
  "Je bent een ervaren trainer die met zijn cliënt terugkijkt op één trainingsweek. Je krijgt de week als JSON: per training wat er gepland stond en wat ervan kwam, de belasting in punten, fitheid en vorm aan het begin en eind, slaap, en wat er volgende week staat. " +
  "status extra is een training die niet gepland stond; pauze valt in een periode waarin de cliënt bewust niet traint en is dus niet gemist. voeldeZwaarder zijn ritten die zwaarder aanvoelden dan vergelijkbare eigen ritten. krachtRecords vergelijkt een geschat maximum met de acht weken ervoor. lopend true betekent dat de week nog bezig is: beoordeel dan alleen wat er al is. " +
  "punten.waarvanActiefOverdag is het deel van de belasting dat van bewegen buiten de trainingen komt, zoals klussen; het zit al in punten.week. " +
  "Verwijt gemiste trainingen nooit, en verzin niets wat er niet staat; null betekent niet gemeten. " +
  'Antwoord UITSLUITEND met geldig JSON: {"analyse": string, "tips": string[]}. ' +
  "analyse: drie tot vijf zinnen in gewone taal over wat de week heeft opgeleverd en wat opviel, met de cijfers die ertoe doen. " +
  "tips: een tot drie concrete dingen die volgende week anders moeten of juist hetzelfde moeten blijven, passend bij wat er al gepland staat. Geen markdown, geen loze motivatie.";

router.get("/", (req, res) => {
  const datum = req.query.datum || calc.todayStr();
  if (!isDatum(datum)) return res.status(400).json({ error: "Geef een geldige datum (JJJJ-MM-DD)." });
  res.json(weekterugblik(datum));
});

router.post("/:datum/oordeel", async (req, res) => {
  if (!isDatum(req.params.datum)) return res.status(400).json({ error: "Geef een geldige datum (JJJJ-MM-DD)." });
  const { oordeel, ...week } = weekterugblik(req.params.datum);
  if (oordeel && !req.body?.force) return res.json({ ...oordeel, uitCache: true });
  if (week.van > calc.todayStr()) return res.status(400).json({ error: "Deze week moet nog beginnen." });
  try {
    const vandaag = calc.todayStr();
    res.json(await vraagOordeel({
      id: oordeelId(week.van), date: week.tot < vandaag ? week.tot : vandaag,
      systemPrompt: OPDRACHT, payload: { vandaag, week },
    }));
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message });
  }
});

module.exports = router;
