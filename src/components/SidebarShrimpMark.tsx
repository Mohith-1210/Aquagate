"use client";

import React, { useId } from "react";

/** High-craft multi-layered artistic shrimp emblem rendered in the navigation rail. */
export function SidebarShrimpMark() {
  const uid = useId().replace(/:/g, "");
  const shellId = `${uid}-shell`;
  const bellyId = `${uid}-belly`;
  const antennaId = `${uid}-antenna`;

  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={shellId} x1="26" y1="9" x2="7" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E8925A" />
          <stop offset="52%" stopColor="#D95D39" />
          <stop offset="100%" stopColor="#A83B1E" />
        </linearGradient>
        <linearGradient id={bellyId} x1="24" y1="12" x2="6" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F2B17E" />
          <stop offset="60%" stopColor="#D95D39" />
          <stop offset="100%" stopColor="#9A3318" />
        </linearGradient>
        <linearGradient id={antennaId} x1="27" y1="12" x2="11" y2="5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E8925A" />
          <stop offset="100%" stopColor="#D95D39" stopOpacity="0.72" />
        </linearGradient>
      </defs>

      <g transform="translate(0.4 0.5) scale(0.97)">
        <g stroke="#E8925A" strokeWidth="1.05" strokeLinecap="round" fill="none" opacity="0.9">
          <path d="M18.4 15.6 C 18.7 17.5, 17.9 19.0, 16.5 19.7" />
          <path d="M16.1 16.2 C 16.4 18.1, 15.6 19.6, 14.1 20.3" />
          <path d="M13.8 17.2 C 14.1 19.0, 13.3 20.5, 11.8 21.1" />
          <path d="M11.6 18.8 C 11.9 20.3, 11.2 21.6, 9.9 22.2" />
        </g>

        <path
          d="M8.9 22.0 C 6.2 21.4, 4.1 22.1, 3.6 23.4 C 4.9 24.4, 7.0 24.1, 8.8 22.8 Z"
          fill={`url(#${bellyId})`}
          stroke="#261A14"
          strokeWidth="0.45"
        />
        <path
          d="M8.8 22.6 C 5.8 23.6, 4.0 25.4, 4.5 26.8 C 6.1 27.2, 7.9 25.5, 9.3 23.2 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.45"
        />
        <path
          d="M9.3 23.1 C 7.7 25.4, 7.5 27.6, 8.9 28.4 C 10.4 27.8, 10.8 25.4, 10.1 23.2 Z"
          fill={`url(#${bellyId})`}
          stroke="#261A14"
          strokeWidth="0.45"
        />

        <path
          d="M8.1 22.3 C 7.7 19.9, 8.1 17.6, 9.2 15.8 L 12.1 17.4 C 11.1 19.1, 10.3 21.0, 9.8 23.0 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.55"
          strokeLinejoin="round"
        />
        <path
          d="M8.9 16.5 C 9.7 14.1, 11.4 12.1, 13.7 10.9 L 15.2 15.4 C 13.6 16.0, 12.3 17.0, 11.4 18.2 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.55"
          strokeLinejoin="round"
        />
        <path
          d="M12.9 11.4 C 15.0 10.0, 17.4 9.3, 19.9 9.5 L 19.2 15.2 C 17.5 15.0, 15.8 15.4, 14.3 16.1 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.55"
          strokeLinejoin="round"
        />

        <path
          d="M18.6 9.6 C 21.8 9.2, 24.8 10.1, 28.5 12.1 C 26.2 13.4, 24.0 14.4, 21.8 15.6 C 20.4 15.5, 19.2 15.4, 18.2 15.4 C 18.9 13.5, 19.0 11.4, 18.6 9.6 Z"
          fill={`url(#${shellId})`}
          stroke="#261A14"
          strokeWidth="0.6"
          strokeLinejoin="round"
        />

        <path
          d="M9.6 19.2 C 9.9 14.6, 13.6 10.8, 19.6 10.4 C 22.8 10.2, 25.2 11.0, 27.1 12.0"
          fill="none"
          stroke="#F7C794"
          strokeWidth="0.9"
          strokeLinecap="round"
          opacity="0.68"
        />
        <path
          d="M18.9 10.2 C 19.6 12.0, 19.6 13.9, 18.9 15.4"
          stroke="#261A14"
          strokeWidth="0.65"
          strokeLinecap="round"
        />
        <path
          d="M14.2 11.5 C 15.0 13.0, 15.3 14.5, 14.9 15.9"
          stroke="#261A14"
          strokeWidth="0.65"
          strokeLinecap="round"
        />
        <path
          d="M10.4 15.0 C 11.3 16.1, 11.8 17.3, 11.7 18.5"
          stroke="#261A14"
          strokeWidth="0.65"
          strokeLinecap="round"
        />

        <circle cx="24.0" cy="11.7" r="1.25" fill="#261A14" />
        <circle cx="24.35" cy="11.35" r="0.42" fill="#FAF6F0" />

        <path
          d="M27.3 11.7 C 29.0 7.6, 23.6 4.0, 13.8 5.6"
          fill="none"
          stroke={`url(#${antennaId})`}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M26.2 13.1 C 29.4 11.9, 29.9 8.7, 27.6 5.9"
          fill="none"
          stroke={`url(#${antennaId})`}
          strokeWidth="0.95"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
