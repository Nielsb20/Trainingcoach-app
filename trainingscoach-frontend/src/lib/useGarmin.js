import { useEffect, useRef, useState } from "react";
import * as api from "../api/client";

const KIJK_MS = 4000;

/**
 * Garmin ophalen vanaf een knop. Het script draait naast de app en komt zelf
 * vragen of er iets te doen is, dus na een klik kijkt dit tot het klaar is.
 */
export function useGarmin(onOpgehaald) {
  const [status, setStatus] = useState(null);
  const [fout, setFout] = useState("");
  const loopt = !!status && (status.bezig || status.wacht);
  const vorige = useRef(null);

  const kijk = () => api.getGarmin().then(setStatus, () => {});
  useEffect(() => { kijk(); }, []);

  // Alleen kijken zolang er iets loopt.
  useEffect(() => {
    if (!loopt) return undefined;
    const id = setInterval(kijk, KIJK_MS);
    return () => clearInterval(id);
  }, [loopt]);

  useEffect(() => {
    if (!status) return;
    if (vorige.current && status.klaarAt !== vorige.current.klaarAt && status.gelukt) onOpgehaald?.();
    vorige.current = status;
  }, [status, onOpgehaald]);

  async function haalOp(opties) {
    setFout("");
    try {
      setStatus(await api.haalGarminOp(opties));
    } catch (err) {
      setFout(err.message);
    }
  }

  return { status, loopt, fout, haalOp, kijk };
}
