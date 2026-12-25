/**
 * The RAIS emblem (architectural skyline + wordmark).
 * Renders bare — no circle, no background, no shadow.
 *
 * Variants:
 *   - "mark"  : skyline + horizontal rule only (compact; used in folio)
 *   - "full"  : skyline + horizontal rule + "RAIS" + "ARCHITECTURE" text
 */
export function Emblem({
  size = 72,
  variant = "full",
  className,
  ariaLabel = "Rais Architecture",
}: {
  size?: number;
  variant?: "mark" | "full";
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <svg
      viewBox="0 0 160 160"
      width={size}
      height={size}
      xmlns="http://www.w3.org/2000/svg"
      aria-label={ariaLabel}
      className={className}
    >
      <g fill="currentColor">
        <path d="M34 108 L34 82 L46 82 L46 62 L58 62 L58 78 L70 78 L70 44 L78 44 L78 78 L90 78 L90 58 L102 58 L102 78 L114 78 L114 72 L128 72 L128 108 Z" />
      </g>
      <line
        x1="26"
        y1="112"
        x2="134"
        y2="112"
        stroke="currentColor"
        strokeWidth={1.2}
      />
      {variant === "full" && (
        <>
          <text
            x="80"
            y="138"
            textAnchor="middle"
            fontFamily="var(--font-text), sans-serif"
            fontWeight={700}
            fontSize={13}
            fill="currentColor"
            letterSpacing={2}
          >
            RAIS
          </text>
          <text
            x="80"
            y="150"
            textAnchor="middle"
            fontFamily="var(--font-mono), monospace"
            fontWeight={500}
            fontSize={4.5}
            fill="currentColor"
            letterSpacing={2.5}
          >
            ARCHITECTURE
          </text>
        </>
      )}
    </svg>
  );
}
