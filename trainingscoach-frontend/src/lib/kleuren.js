/**
 * Kleuren voor grafieken. recharts kan geen CSS-variabelen lezen in al zijn
 * onderdelen, dus staan ze hier; de rest van de app gebruikt styles.css.
 *
 * Teal, oranje, paars en rood zijn onderling te onderscheiden, ook als je
 * kleurenblind bent, en halen 3:1 op de donkerblauwe tegels. Kies een nieuwe
 * kleur niet op het oog: paars en blauw naast elkaar bijvoorbeeld vallen samen.
 */
export const KLEUR = {
  teal: "#1fa595",
  oranje: "#d98a1f",
  paars: "#9a7bea",
  rood: "#d0405a",
  blauw: "#4b86e8",
  roze: "#d0559a",
  grijs: "#8b97b5",
};

/** Zone 1 tot en met 7, van rustig (koel) naar maximaal (warm). */
export const ZONE_COLORS = [KLEUR.blauw, KLEUR.teal, KLEUR.oranje, KLEUR.rood, KLEUR.paars, "#c0508f", KLEUR.grijs];

/** De kleur hoort bij de sport en is op elk scherm dezelfde. */
const SPORTKLEUR = {
  Fietsen: KLEUR.teal, Kracht: KLEUR.oranje, Wandelen: KLEUR.paars, Hardlopen: KLEUR.rood, Zwemmen: KLEUR.roze,
  // Geen sport: grijs, zodat je trainingen eruit springen.
  "Actief overdag": KLEUR.grijs,
};
export const kleurVan = (sport) => SPORTKLEUR[sport] || KLEUR.grijs;

export const RASTER = "rgba(255,255,255,0.12)";
export const AS = "#c3cce6";
export const TOOLTIP = { background: "#0b1024", border: "1px solid #2c3866", borderRadius: 12, color: "#fff" };
