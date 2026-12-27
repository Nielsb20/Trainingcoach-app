import { useRef } from "react";

const AFSTAND = 60;
const RAND = 24;

/** Kan dit element, of iets eromheen tot aan `tot`, zelf zijwaarts schuiven? */
function schuiftZelf(el, tot) {
  for (let e = el; e && e !== tot; e = e.parentElement) {
    if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true;
  }
  return false;
}

/**
 * Vegen met één vinger; zet het resultaat als props op het element.
 *
 * Telt alleen als de beweging duidelijk zijwaarts is, zodat scrollen scrollen
 * blijft. Vanaf de rand van het scherm telt niet: daar zit op een iPhone het
 * gebaar voor vorige pagina. Ook niet in een pop-up of een tabel die zelf schuift.
 */
export default function useVeeg({ naarLinks, naarRechts }) {
  const begin = useRef(null);
  return {
    onTouchStart: (e) => {
      const t = e.touches[0];
      const mag = e.touches.length === 1 && t.clientX > RAND && t.clientX < window.innerWidth - RAND
        && !e.target.closest('[role="dialog"], input, textarea, select') && !schuiftZelf(e.target, e.currentTarget);
      begin.current = mag ? { x: t.clientX, y: t.clientY } : null;
    },
    onTouchCancel: () => { begin.current = null; },
    onTouchEnd: (e) => {
      const van = begin.current;
      begin.current = null;
      if (!van) return;
      const dx = e.changedTouches[0].clientX - van.x;
      const dy = e.changedTouches[0].clientY - van.y;
      if (Math.abs(dx) < AFSTAND || Math.abs(dx) < 2 * Math.abs(dy)) return;
      (dx < 0 ? naarLinks : naarRechts)?.();
    },
  };
}
