/** A monkey in a turtleneck, drawn in the site's line-and-flat-tone style. Stand-in for the real portrait. */
export default function Portrait() {
  const line = { stroke: "var(--ink)", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg viewBox="0 0 400 500" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <rect width="400" height="500" fill="var(--paper-deep)" />
      <rect x="40" y="40" width="320" height="420" fill="none" stroke="var(--muted)" strokeWidth="1" opacity="0.5" />
      {/* shoulders + turtleneck */}
      <path d="M30 500 C40 430 110 400 160 392 L240 392 C290 400 360 430 370 500 Z" fill="var(--ink)" />
      <path d="M150 360 L250 360 L256 415 C230 432 170 432 144 415 Z" fill="var(--muted)" {...line} stroke="var(--paper)" strokeWidth="1" />
      <path d="M152 385 C185 400 215 400 248 385 M150 372 C185 386 215 386 250 372" fill="none" stroke="var(--paper)" strokeWidth="1" opacity="0.6" />
      {/* ears */}
      <g {...line} fill="var(--accent)">
        <circle cx="82" cy="235" r="40" />
        <circle cx="318" cy="235" r="40" />
      </g>
      <circle cx="84" cy="235" r="23" fill="var(--paper-deep)" stroke="var(--ink)" strokeWidth="1" />
      <circle cx="316" cy="235" r="23" fill="var(--paper-deep)" stroke="var(--ink)" strokeWidth="1" />
      {/* head + a neat tuft */}
      <circle cx="200" cy="235" r="122" fill="var(--accent)" {...line} />
      <path d="M170 118 C180 92 200 96 202 118 C206 98 226 98 228 120" fill="var(--accent)" {...line} />
      {/* heart-shaped face */}
      <path d="M200 222 C190 190 132 182 124 222 C114 262 136 294 160 322 C176 342 190 350 200 350 C210 350 224 342 240 322 C264 294 286 262 276 222 C268 182 210 190 200 222 Z" fill="var(--paper)" {...line} strokeWidth="1" />
      {/* muzzle */}
      <ellipse cx="200" cy="296" rx="50" ry="38" fill="var(--paper-deep)" />
      <path d="M186 284 q-4 4 0 7 M214 284 q4 4 0 7" fill="none" {...line} />
      <path d="M176 318 L224 318" fill="none" {...line} strokeWidth="2" />
      {/* deadpan eyes: heavy lids, level brows */}
      <g fill="var(--ink)">
        <circle cx="164" cy="238" r="10" />
        <circle cx="236" cy="238" r="10" />
      </g>
      <g fill="var(--paper)" opacity="0.9"><circle cx="166" cy="233" r="2.6" /><circle cx="238" cy="233" r="2.6" /></g>
      <g fill="none" {...line} strokeWidth="2.5">
        <path d="M148 235 L180 235 M220 235 L252 235" />
        <path d="M146 214 C160 208 174 208 184 212 M216 212 C226 208 240 208 254 214" />
      </g>
    </svg>
  );
}
