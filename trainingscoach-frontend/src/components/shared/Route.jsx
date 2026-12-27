import { routePunten } from "../../lib/dashboard";

/** Je route als lijn, met een stip waar je begon. Geen kaart eronder, dus er gaat niets naar buiten. */
export default function Route({ polyline }) {
  const route = routePunten(polyline);
  if (!route) return null;
  return (
    <svg viewBox="0 0 100 100" role="img" aria-label="Je route">
      <polyline points={route.map((p) => p.join(",")).join(" ")} fill="none" stroke="#c5f2ee" strokeWidth="2" strokeLinejoin="round" />
      <circle cx={route[0][0]} cy={route[0][1]} r="3" fill="#ffb37a" />
    </svg>
  );
}
