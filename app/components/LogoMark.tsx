/* Marca do Terny — Direção "Fio de Ouro": "t" dourado no ônix.
   Mesmo desenho do ícone do app (lib/pwa-icon) e do favicon.
   Use junto do Wordmark (tern + y dourado em Fraunces). */
export function LogoMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`rounded-[28%] shadow-lg shadow-black/30 ${className}`}
    >
      <rect x="0.5" y="0.5" width="31" height="31" rx="9" fill="#141317" stroke="#C79A54" strokeOpacity="0.35" />
      <path d="M16 9 L16 23" stroke="#C79A54" strokeWidth="2.7" strokeLinecap="round" />
      <path d="M10.5 13 L21.5 13" stroke="#C79A54" strokeWidth="2.7" strokeLinecap="round" />
    </svg>
  )
}
