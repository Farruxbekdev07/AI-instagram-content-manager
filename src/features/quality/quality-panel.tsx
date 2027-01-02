import { CRITERIA, GOOD_SCORE, type QualityReport } from "./report";

/** Advice only: it changes nothing, and a low score blocks nothing. */
export function QualityPanel({ report, basis, className = "" }: { report: QualityReport; basis: string; className?: string }) {
  const good = (score: number) => score >= GOOD_SCORE;
  return <section aria-labelledby="quality-heading" className={`rounded-2xl border border-line bg-white p-5 shadow-panel ${className}`}>
    <div className="flex items-baseline justify-between gap-3"><h2 id="quality-heading" className="font-semibold">Content quality</h2><p className={`text-lg font-semibold ${good(report.score) ? "text-emerald-700" : "text-amber-700"}`}>{report.score}<span className="text-xs font-normal text-muted"> / 100</span></p></div>
    <p className="mt-1 text-xs text-muted">{basis} Checked by fixed rules, not by a reader: use it as a hint. Nothing is changed for you.</p>
    <ul className="mt-4 space-y-3">{report.criteria.map(({ id, score, reason, advice }) => <li key={id}>
      <div className="flex justify-between gap-3 text-sm"><span className="font-medium">{CRITERIA[id]}</span><span className={good(score) ? "text-emerald-700" : "text-amber-700"}>{good(score) ? "" : "Improve · "}{score}</span></div>
      <div aria-hidden="true" className="mt-1 h-1 overflow-hidden rounded-full bg-canvas"><div className={`h-full ${good(score) ? "bg-emerald-600" : "bg-amber-500"}`} style={{ width: `${score}%` }} /></div>
      {reason && <p className="mt-1.5 break-words text-xs text-muted">{reason}</p>}
      {advice && <p className="mt-1 break-words text-xs">{advice}</p>}
    </li>)}</ul>
  </section>;
}
