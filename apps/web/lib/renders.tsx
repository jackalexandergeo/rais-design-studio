import React from "react";

/**
 * Inline SVG stand-ins for the architectural renders.
 * These are the same hand-drawn placeholders from the design mockup — they
 * get replaced with real images once the friend uploads them.
 */

export const VillaAzulRender = (
  <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="skyVA" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#3d3429" />
        <stop offset="100%" stopColor="#0f0c08" />
      </linearGradient>
    </defs>
    <rect width="1600" height="900" fill="url(#skyVA)" />
    <g stroke="#e8dfce" strokeWidth={1} fill="none" opacity={0.85}>
      <path d="M0 620 Q240 560 480 600 T960 580 T1440 620 L1600 620 L1600 900 L0 900 Z" fill="#1a1611" stroke="#5a4e3d" />
      <rect x="440" y="440" width="720" height="220" />
      <rect x="440" y="440" width="160" height="220" />
      <rect x="1000" y="440" width="160" height="220" />
      <line x1="440" y1="510" x2="1160" y2="510" />
      <line x1="600" y1="440" x2="600" y2="660" />
      <line x1="1000" y1="440" x2="1000" y2="660" />
      <g opacity={0.5}>
        <line x1="660" y1="510" x2="660" y2="660" />
        <line x1="720" y1="510" x2="720" y2="660" />
        <line x1="780" y1="510" x2="780" y2="660" />
        <line x1="840" y1="510" x2="840" y2="660" />
        <line x1="900" y1="510" x2="900" y2="660" />
        <line x1="940" y1="510" x2="940" y2="660" />
      </g>
      <line x1="400" y1="440" x2="1200" y2="440" strokeWidth={1.6} />
      <rect x="520" y="700" width="560" height="36" opacity={0.4} fill="#4e6d78" stroke="#8aa5b0" />
      <circle cx="220" cy="580" r="50" />
      <circle cx="1380" cy="590" r="56" />
      <line x1="220" y1="580" x2="220" y2="660" />
      <line x1="1380" y1="590" x2="1380" y2="670" />
    </g>
  </svg>
);

export const CapillaRender = (
  <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="skyCA" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#2e2820" />
        <stop offset="100%" stopColor="#0c0a07" />
      </linearGradient>
    </defs>
    <rect width="1600" height="900" fill="url(#skyCA)" />
    <g stroke="#e8dfce" strokeWidth={1} fill="none" opacity={0.85}>
      <line x1="0" y1="700" x2="1600" y2="700" strokeWidth={1.4} />
      <polygon points="560,700 800,300 1040,700" fill="#1e1915" stroke="#e8dfce" />
      <line x1="800" y1="300" x2="800" y2="700" />
      <g opacity={0.5}>
        <line x1="640" y1="700" x2="770" y2="420" />
        <line x1="960" y1="700" x2="830" y2="420" />
      </g>
      <rect x="770" y="620" width="60" height="80" fill="#0f0c08" />
      <circle cx="800" cy="200" r="14" strokeWidth={1.4} />
      <line x1="800" y1="210" x2="800" y2="298" strokeWidth={0.6} />
    </g>
  </svg>
);

export const TresVolRender = (
  <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="skyTV" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#3a3225" />
        <stop offset="100%" stopColor="#0f0c08" />
      </linearGradient>
    </defs>
    <rect width="1600" height="900" fill="url(#skyTV)" />
    <g stroke="#e8dfce" strokeWidth={1} fill="none" opacity={0.85}>
      <line x1="0" y1="680" x2="1600" y2="680" strokeWidth={1.4} />
      <rect x="260" y="440" width="300" height="240" fill="#1e1915" />
      <rect x="620" y="360" width="340" height="320" fill="#1e1915" />
      <rect x="1020" y="500" width="300" height="180" fill="#1e1915" />
      <g opacity={0.5}>
        <line x1="320" y1="500" x2="500" y2="500" />
        <line x1="320" y1="560" x2="500" y2="560" />
        <line x1="320" y1="620" x2="500" y2="620" />
        <line x1="680" y1="440" x2="900" y2="440" />
        <line x1="680" y1="520" x2="900" y2="520" />
        <line x1="680" y1="600" x2="900" y2="600" />
        <line x1="1080" y1="560" x2="1260" y2="560" />
        <line x1="1080" y1="620" x2="1260" y2="620" />
      </g>
    </g>
  </svg>
);
