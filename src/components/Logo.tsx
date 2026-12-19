/** O mesmo desenho do ícone do app: o prompt `>_`. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="logo">
      <rect width="512" height="512" rx="112" fill="#141d27" stroke="#2a3644" strokeWidth="16" />
      <path d="M140 176 L228 256 L140 336" fill="none" stroke="#f2a65a" strokeWidth="48" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M268 340 H380" stroke="#7dd3c0" strokeWidth="48" strokeLinecap="round" />
    </svg>
  );
}
