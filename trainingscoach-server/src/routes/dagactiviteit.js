"use strict";

const express = require("express");
const calc = require("../lib/calculations");
const { dagactiviteit } = require("../lib/dagactiviteit");
const { plusDagen } = require("../lib/vormVooruit");

const router = express.Router();

// GET /api/dagactiviteit?dagen=91
router.get("/", (req, res) => {
  const dagen = Math.min(Math.max(Math.round(Number(req.query.dagen)) || 91, 1), 730);
  const vandaag = calc.todayStr();
  res.json(dagactiviteit(plusDagen(vandaag, 1 - dagen), vandaag));
});

module.exports = router;
