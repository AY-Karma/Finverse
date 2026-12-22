import './recapArtwork.css'

/** Illustration for statement updates, and the placeholder for a performer page with nothing to rank. */
export function RecapArtwork({ kind }: { kind: 'winners' | 'laggards' | 'updates' }) {
  if (kind !== 'updates') return <svg className="recap-artwork recap-artwork--empty" viewBox="0 0 400 220" fill="none" aria-hidden="true" focusable="false">
    <path d="M40 72h320M40 110h320M40 148h320" stroke="currentColor" strokeDasharray="2 7" />
    <circle cx="200" cy="110" r="24" fill="var(--surface-1)" stroke="currentColor" strokeDasharray="3 5" />
  </svg>

  return <svg className="recap-artwork recap-artwork--updates" viewBox="0 0 400 220" fill="none" aria-hidden="true" focusable="false">
    <ellipse cx="200" cy="196" rx="112" ry="9" fill="currentColor" opacity=".05" />
    <g className="recap-document recap-document--back"><rect x="130" y="36" width="148" height="150" rx="10" fill="var(--story-art-back)" stroke="currentColor" strokeOpacity=".25" /></g>
    <g className="recap-document recap-document--middle"><rect x="116" y="26" width="148" height="150" rx="10" fill="var(--story-art-back)" stroke="currentColor" strokeOpacity=".4" /></g>
    <g className="recap-document recap-document--front">
      <rect x="102" y="16" width="148" height="150" rx="10" fill="var(--surface-1)" stroke="currentColor" strokeOpacity=".7" />
      <path d="M122 42h52M122 51h32" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".55" />
      {[77, 103, 129].map((y, index) => <g className="recap-document-row" key={y} style={{ animationDelay: `${.35 + index * .12}s` }}>
        <rect x="122" y={y - 6} width="12" height="12" rx="3" fill="currentColor" opacity=".15" />
        <path d={`M144 ${y}h44m18 0h24`} stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".45" />
      </g>)}
    </g>
    <g className="recap-update-seal"><circle cx="264" cy="143" r="32" fill="var(--surface-1)" stroke="currentColor" strokeWidth="1.5" /><path className="recap-check" d="m251 143 9 9 17-18" pathLength="1" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></g>
  </svg>
}
