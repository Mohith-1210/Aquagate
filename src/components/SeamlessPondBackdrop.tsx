import React from "react";

/** Full-viewport seamless SVG pond and stylized shrimp pattern (subtle editorial watermark). */
export function SeamlessPondBackdrop() {
  return (
    <div
      className="pointer-events-none fixed inset-0 md:left-56 z-0 overflow-hidden select-none"
      aria-hidden="true"
    >
      <svg
        className="animate-coastal-drift w-[calc(100%+72px)] h-[calc(100%+72px)] -ml-9 -mt-9 opacity-[0.06]"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="aquagate-pond-ripples"
            width="360"
            height="360"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="92" cy="96" r="34" fill="none" stroke="#261A14" strokeWidth="1.1" />
            <circle
              cx="92"
              cy="96"
              r="58"
              fill="none"
              stroke="#261A14"
              strokeWidth="0.8"
              strokeDasharray="6 6"
            />
            <circle cx="278" cy="264" r="42" fill="none" stroke="#D95D39" strokeWidth="1" />
            <circle
              cx="278"
              cy="264"
              r="70"
              fill="none"
              stroke="#261A14"
              strokeWidth="0.75"
              strokeDasharray="4 7"
            />
            <path d="M0 180 Q 90 155 180 180 T 360 180" fill="none" stroke="#261A14" strokeWidth="0.9" />
            <path d="M0 320 Q 90 300 180 320 T 360 320" fill="none" stroke="#261A14" strokeWidth="0.75" />
            <path d="M0 40 Q 90 20 180 40 T 360 40" fill="none" stroke="#D95D39" strokeWidth="0.75" />

            <g transform="translate(230 62) rotate(14)">
              <path
                d="M12 42 C 12 22 26 10 46 10 C 55 10 62 14 66 20 C 59 19 52 22 48 27"
                fill="none"
                stroke="#261A14"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <path
                d="M23 40 C 24 30 32 23 42 23"
                fill="none"
                stroke="#261A14"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
              <path
                d="M12 42 L6 49 M12 42 L17 50 M66 20 C72 14 75 7 70 2"
                fill="none"
                stroke="#261A14"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
            </g>

            <g transform="translate(64 236) rotate(-18) scale(0.88)">
              <path
                d="M12 42 C 12 22 26 10 46 10 C 55 10 62 14 66 20 C 59 19 52 22 48 27"
                fill="none"
                stroke="#D95D39"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <path
                d="M23 40 C 24 30 32 23 42 23"
                fill="none"
                stroke="#D95D39"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
              <path
                d="M12 42 L6 49 M12 42 L17 50 M66 20 C72 14 75 7 70 2"
                fill="none"
                stroke="#D95D39"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#aquagate-pond-ripples)" />
      </svg>
    </div>
  );
}
