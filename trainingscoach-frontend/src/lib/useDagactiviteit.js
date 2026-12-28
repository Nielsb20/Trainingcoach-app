import { useCallback, useEffect, useState } from "react";
import * as api from "../api/client";

/**
 * Wat je buiten je trainingen om deed. Geeft een functie die voor een periode
 * { minuten, punten, dagen, gemeten } teruggeeft, of null als er die dagen niets
 * gemeten is. Lukt het ophalen niet, dan blijft het weg: de rest van het scherm
 * hangt er niet van af.
 */
export default function useDagactiviteit() {
  const [dagen, setDagen] = useState([]);
  useEffect(() => {
    let weg = false;
    api.getDagactiviteit().then((d) => { if (!weg) setDagen(d?.dagen || []); }, () => {});
    return () => { weg = true; };
  }, []);
  return useCallback((van, tot) => {
    const binnen = dagen.filter((d) => d.datum >= van && d.datum <= tot);
    if (!binnen.length) return null;
    const som = (veld) => binnen.reduce((s, d) => s + d[veld], 0);
    return { minuten: som("minuten"), punten: som("punten"), gemeten: binnen.length, dagen: binnen.filter((d) => d.minuten).reverse() };
  }, [dagen]);
}
