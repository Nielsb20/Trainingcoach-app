import { useEffect, useMemo, useState } from "react";
import * as api from "../api/client";
import { computeForm } from "./calculations";

/** Je vorm van vandaag, met de herstelgegevens erbij gehaald. Zelfde getal als op Vandaag. */
export default function useVorm({ cardioLogs, workoutLogs, profiel }) {
  const [nachten, setNachten] = useState([]);
  useEffect(() => {
    let weg = false;
    // Lukt het niet, dan blijft de vorm uit training over; dat staat er dan bij.
    api.getWellnessLogs(40).then((n) => { if (!weg) setNachten(n); }, () => {});
    return () => { weg = true; };
  }, []);
  return useMemo(
    () => computeForm({ cardioLogs, workoutLogs, wellnessLogs: nachten, profiel }),
    [cardioLogs, workoutLogs, nachten, profiel]
  );
}
