// HackNyang KAC symbol (isometric cube + 6-spoke helm — deliberately not the 7-spoke Kubernetes logo)
// and the Cube mascot (grey robot cat, purple eyes, helm badge). Mascot is used only on
// connection/onboarding, empty states and diagnosis summaries.
export function KacLogo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="HackNyang KAC">
      <g fill="none" stroke="#A46CF2" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
        <path d="M32 6 54 18.5v27L32 58 10 45.5v-27Z" />
        <path d="M32 32v26M32 32l22-13.5M32 32 10 18.5" opacity=".55" />
        <circle cx="32" cy="32" r="10" />
        <path d="M32 18v4M32 42v4M44 25l-3.5 2M23.5 37 20 39M44 39l-3.5-2M23.5 27 20 25" />
      </g>
      <circle cx="32" cy="32" r="3.6" fill="#A46CF2" />
    </svg>
  );
}

export function CubeMascot({ size = 96, mood = 'calm' }: { size?: number; mood?: 'calm' | 'alert' | 'happy' }) {
  const eye = mood === 'alert' ? '#F5A524' : '#A46CF2';
  return (
    <svg className="cube" width={size} height={size} viewBox="0 0 120 120" role="img" aria-label="Cube (큐브) 마스코트">
      <path d="M22 44 18 12l26 18M98 44l4-32-26 18" fill="#8C93A3" stroke="#5F6676" strokeWidth="3" strokeLinejoin="round" />
      <path d="M25 22l9 10M95 22l-9 10" stroke="#C9A6FF" strokeWidth="3" strokeLinecap="round" />
      <rect x="16" y="30" width="88" height="74" rx="24" fill="#A3AAB8" stroke="#5F6676" strokeWidth="3" />
      <rect x="26" y="50" width="68" height="38" rx="15" fill="#151326" />
      {mood === 'happy'
        ? <g stroke={eye} strokeWidth="4.5" strokeLinecap="round" fill="none"><path d="M38 70q6-8 12 0M70 70q6-8 12 0" /></g>
        : <g fill={eye}><ellipse cx="44" cy="68" rx="7" ry={mood === 'alert' ? 8 : 6.5} /><ellipse cx="76" cy="68" rx="7" ry={mood === 'alert' ? 8 : 6.5} /><circle cx="46" cy="65.5" r="2" fill="#fff" /><circle cx="78" cy="65.5" r="2" fill="#fff" /></g>}
      <path d="M55 80q2.5 3 5 0 2.5 3 5 0" stroke="#C9A6FF" strokeWidth="2" fill="none" strokeLinecap="round" />
      <g transform="translate(60 39)">
        <circle r="8.5" fill="#151326" stroke="#A46CF2" strokeWidth="2.4" />
        <g stroke="#A46CF2" strokeWidth="2.2" strokeLinecap="round">{[0, 60, 120, 180, 240, 300].map((a) => <line key={a} x1="0" y1="0" x2={Math.cos((a * Math.PI) / 180) * 11} y2={Math.sin((a * Math.PI) / 180) * 11} />)}</g>
        <circle r="3" fill="#A46CF2" />
      </g>
      <path d="M6 66h10M6 74h10M104 66h10M104 74h10" stroke="#5F6676" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
