import { useCallback, useEffect, useState } from "react";
import * as api from "../api/client";

// Je vorm, de week en de grafiek staan naast elkaar op het scherm en rekenen er
// allemaal mee; na een keuze moeten ze samen verversen.
const luisteraars = new Set();
export const actiefGewijzigd = () => luisteraars.forEach((ververs) => ververs());

/**
 * Wat je buiten je trainingen om deed: `dagen` voor computeForm en
 * belastingPerWeek, en `actiefIn(van, tot)` voor een periode, die null geeft als
 * er die dagen niets gemeten is. `versie` loopt op als er iets aan gekozen is.
 * Geef je trainingen mee: een nieuwe rit haalt zijn tijd uit deze dagen.
 * Lukt het ophalen niet, dan blijft het weg.
 */
export default function useDagactiviteit(cardioLogs, workoutLogs) {
  const [dagen, setDagen] = useState([]);
  const [versie, setVersie] = useState(0);
  useEffect(() => {
    const ververs = () => setVersie((v) => v + 1);
    luisteraars.add(ververs);
    return () => { luisteraars.delete(ververs); };
  }, []);
  useEffect(() => {
    let weg = false;
    api.getDagactiviteit().then((d) => { if (!weg) setDagen(d?.dagen || []); }, () => {});
    return () => { weg = true; };
  }, [versie, cardioLogs, workoutLogs]);
  const actiefIn = useCallback((van, tot) => {
    const binnen = dagen.filter((d) => d.datum >= van && d.datum <= tot);
    if (!binnen.length) return null;
    const som = (veld) => binnen.reduce((s, d) => s + d[veld], 0);
    return {
      minuten: som("minuten"), punten: som("punten"), gemeten: binnen.length,
      vraag: binnen.some((d) => d.controleren), dagen: binnen.filter((d) => d.minuten).reverse(),
    };
  }, [dagen]);
  return { dagen, actiefIn, versie };
}
