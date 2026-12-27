import { useState } from "react";
import { todayStr } from "./calculations";
import { maandagVan, plusDagen } from "./dashboard";
import useVeeg from "./useVeeg";

/**
 * Door weken bladeren met knoppen of een veeg, zoals op Voortgang, Week.
 *
 * `datums` zijn de dagen waarop iets staat: verder terug dan de eerste heeft geen
 * zin, en vooruit houdt op bij deze week. `begin` is een dag in de week waarmee
 * je start. `uit` zet het vegen stil, bijvoorbeeld als de hele lijst openstaat.
 */
export default function useWeken({ datums, begin, uit = false }) {
  const [gekozen, setGekozen] = useState(null);
  const [richting, setRichting] = useState("");
  const deze = maandagVan(todayStr());
  const eerste = datums.reduce((min, d) => (d && d < min ? d : min), deze);
  const start = maandagVan(begin || deze);
  const van = gekozen ?? (start > deze ? deze : start);
  const tot = plusDagen(van, 6);
  const magTerug = van > eerste;
  const magVerder = van < deze;
  const blader = (n) => {
    if (n < 0 ? !magTerug : !magVerder) return;
    setRichting(n < 0 ? " tc-week-terug" : " tc-week-verder");
    setGekozen(plusDagen(van, 7 * n));
  };
  const veeg = useVeeg({ naarRechts: () => !uit && blader(-1), naarLinks: () => !uit && blader(1) });
  return {
    van, tot, lopend: van === deze, magTerug, magVerder, blader, veeg, richting,
    kies: (maandag) => { setRichting(""); setGekozen(maandag); },
    bevat: (datum) => datum >= van && datum <= tot,
  };
}
