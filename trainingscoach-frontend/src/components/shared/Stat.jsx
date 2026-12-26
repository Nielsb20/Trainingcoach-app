/** Eén kerncijfer bovenaan een analyse. */
export default function Stat({ label, value, unit }) {
  return (
    <div className="tc-detail-stat">
      <span className="tc-detail-stat-label">{label}</span>
      <span className="tc-detail-stat-value">{value}</span>
      {unit && <span className="tc-detail-stat-unit">{unit}</span>}
    </div>
  );
}
