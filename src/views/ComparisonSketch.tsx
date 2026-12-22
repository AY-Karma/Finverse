import './comparisonSketch.css'

/** Two faint lines standing in for the chart while there is nothing to plot. */
export function ComparisonSketch({ loading }: { loading: boolean }) {
  return <svg className="comparison-sketch" data-loading={loading} viewBox="0 0 320 96" fill="none" aria-hidden="true" focusable="false">
    <path className="comparison-sketch-grid" d="M0 12h320M0 36h320M0 60h320M0 84h320" />
    <path className="comparison-sketch-line comparison-sketch-line--benchmark" pathLength="1" d="M0 72C40 72 52 56 88 60s52 18 84 8 44-34 76-30 44 12 72 4" />
    <path className="comparison-sketch-line comparison-sketch-line--portfolio" pathLength="1" d="M0 72c36 0 48-28 84-28s48 14 80 6 40-26 76-28 48-6 80-10" />
  </svg>
}
