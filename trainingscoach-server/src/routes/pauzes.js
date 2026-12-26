"use strict";

const express = require("express");
const { db } = require("../db/db");
const { allePauzes, bewaarPauze } = require("../lib/pauze");

const router = express.Router();

router.get("/", (req, res) => res.json(allePauzes()));

router.put("/:id", (req, res) => {
  try {
    res.json(bewaarPauze({ ...req.body, id: req.params.id }));
  } catch (err) {
    if (err.status !== 400) throw err;
    res.status(400).json({ error: err.message });
  }
});

router.delete("/:id", (req, res) => {
  db.prepare("DELETE FROM pauzes WHERE id = ?").run(req.params.id);
  res.status(204).end();
});

module.exports = router;
