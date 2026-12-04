"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";

export default function OpeningSplashPage() {
  const router = useRouter();
  const [isExiting, setIsExiting] = useState(false);
  const navTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
      }
    };
  }, []);

  const handleEnter = () => {
    if (isExiting) return;
    setIsExiting(true);
    navTimerRef.current = window.setTimeout(() => {
      router.push("/audit");
    }, 280);
  };

  return (
    <motion.main
      initial={{ opacity: 1 }}
      animate={{ opacity: isExiting ? 0 : 1, scale: isExiting ? 0.988 : 1 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="w-screen min-h-screen bg-surface relative flex items-center justify-center overflow-hidden"
    >
      {/* Stage 1 (0–1.2s): Delicate SVG stroke-draw contour lines spanning 100% of viewport */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        className="pointer-events-none select-none fixed inset-0 w-screen h-screen z-0"
      >
        <motion.path
          d="M-40 620 C 260 510, 480 710, 820 560 C 1080 445, 1260 520, 1490 420"
          fill="none"
          stroke="#B8A58E"
          strokeWidth="1.25"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 0.42 }}
          transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
        />
        <motion.path
          d="M-30 280 C 290 190, 520 340, 860 220 C 1120 128, 1300 225, 1480 140"
          fill="none"
          stroke="#D9CBB8"
          strokeWidth="1.2"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 0.5 }}
          transition={{ duration: 1.2, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
        />
        <motion.path
          d="M-60 770 C 310 675, 620 825, 960 695 C 1180 610, 1340 670, 1500 590"
          fill="none"
          stroke="#D95D39"
          strokeWidth="0.9"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 0.18 }}
          transition={{ duration: 1.2, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
        />
        <motion.circle
          cx="1160"
          cy="210"
          r="155"
          fill="none"
          stroke="#D9CBB8"
          strokeWidth="1"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 0.35 }}
          transition={{ duration: 1.15, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>

      {/* Full-viewport edge-to-edge composition */}
      <div className="relative z-10 w-screen min-h-screen flex items-center justify-center">
        <div className="relative w-screen h-screen flex flex-col items-center justify-center">
          {/* Stage 1 (0–1.2s): Painterly shrimp artwork fade-in, gentle scale & subtle ambient float */}
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 1.15, ease: [0.22, 1, 0.36, 1] }}
            className="w-full h-full flex items-center justify-center px-4 md:px-10"
          >
            <motion.img
              src="/images/painterly-shrimp.png"
              alt="Sweeping terracotta and espresso ink illustration of a Pacific white shrimp"
              animate={{ y: [0, -6, 0] }}
              transition={{ duration: 7, repeat: Infinity, ease: "easeInOut", delay: 1.2 }}
              className="w-full max-w-[1380px] h-auto max-h-[92vh] object-contain mix-blend-multiply brightness-[1.03] contrast-[1.04] [mask-image:radial-gradient(ellipse_at_center,black_62%,transparent_96%)] pointer-events-none select-none"
            />
          </motion.div>

          {/* Typography & CTA tucked neatly inside the open negative space beneath the inner arch */}
          <div className="static md:absolute md:left-[18%] md:right-[30%] md:bottom-[15%] pb-10 md:pb-0 px-6 flex flex-col items-center text-center gap-gutter-md">
            {/* Stage 2 (1.0–1.6s): Title + signature line upward fade-in */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 1.0, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-col items-center gap-gutter-xs"
            >
              <h1 className="font-display text-display-lg text-on-surface tracking-tight text-[42px] sm:text-[52px] leading-[48px] sm:leading-[58px]">
                AquaGate
              </h1>
              <p className="font-body text-title-lg text-on-surface-variant text-pretty">
                Verified before the net hits the water.
              </p>
            </motion.div>

            {/* Stage 3 (1.5–2.0s): Enter AquaGate button fade-in */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 1.5, ease: [0.22, 1, 0.36, 1] }}
            >
              <button
                type="button"
                onClick={handleEnter}
                className="inline-flex items-center justify-center gap-gutter-sm px-8 py-3.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-terracotta transition-colors duration-state-change ease-out cursor-pointer"
              >
                <span className="font-label text-label-lg">Enter AquaGate →</span>
              </button>
            </motion.div>
          </div>
        </div>
      </div>
    </motion.main>
  );
}
