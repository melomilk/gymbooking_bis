// PulseGym logo: a pulse line shaped like the letter "P" in a rounded square,
// followed by the "PulseGym" wordmark. Pure SVG + text, no image files.
export function LogoMark({ size = 36, inverted = false }: { size?: number; inverted?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <rect width="48" height="48" rx="11" fill={inverted ? "#FF4A3D" : "#111318"} />
      <polyline points="8,26 16,26 20,17 25,34 30,11 33,26 35,26" fill="none" stroke="#FAFAF8"
        strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="39.5" cy="28.5" r="3.4" fill={inverted ? "#111318" : "#FF4A3D"} />
    </svg>
  );
}

export default function Logo({ inverted = false }: { inverted?: boolean }) {
  return (
    <span className={`brand${inverted ? " inverted" : ""}`}>
      <LogoMark inverted={inverted} />
      <span className="brand-word">Pulse<span>Gym</span></span>
    </span>
  );
}
