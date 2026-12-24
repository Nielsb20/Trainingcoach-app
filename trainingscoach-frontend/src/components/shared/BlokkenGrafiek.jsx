/** Een training als blokjes: breedte is duur, hoogte is vermogen. */
export default function BlokkenGrafiek({ segments, ftp, position = 0, klein = false }) {
  const totaal = segments.reduce((sum, s) => sum + s.seconds, 0);
  const top = Math.max(ftp, ...segments.map((s) => Math.max(s.from, s.to)));
  let x = 0;
  return (
    <svg className={"tc-erg-profile" + (klein ? " tc-erg-profile-klein" : "")} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      {segments.map((s, i) => {
        const w = (s.seconds / totaal) * 1000;
        const van = 100 - (s.from / top) * 100;
        const tot = 100 - (s.to / top) * 100;
        const vorm = `${x},100 ${x},${van} ${x + w},${tot} ${x + w},100`;
        x += w;
        return <polygon key={i} points={vorm} className={s.pct >= 88 ? "tc-erg-hard" : "tc-erg-easy"} />;
      })}
      <rect x="0" y="0" height="100" width={(position / totaal) * 1000} className="tc-erg-done" />
    </svg>
  );
}
