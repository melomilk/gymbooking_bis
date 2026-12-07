/** PulseGym brand mark (logo sheet): pulse line in a rounded square. Inverted version for dark backgrounds. */
export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="logo-mark">
      <rect width="64" height="64" rx="15" fill="#FF4A3D" />
      <path d="M11 34h9l3.5-7 4.5 13 5-25 4.5 30 3.5-11h3.5" fill="none" stroke="#fff"
        strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="50" cy="34" r="4" fill="#111318" />
    </svg>
  );
}

/** Mark + "PulseGym" wordmark. */
export function Logo({ size = 36 }: { size?: number }) {
  return (
    <>
      <LogoMark size={size} />
      <span className="wordmark">Pulse<span>Gym</span></span>
    </>
  );
}
