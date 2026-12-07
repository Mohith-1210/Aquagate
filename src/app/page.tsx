"use client";

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";

const CTA_REVEAL_SEC = 2.6;
const CTA_SAFETY_TIMEOUT_MS = 3600;
const READY_FALLBACK_MS = 600;

export default function OpeningSplashPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [showCta, setShowCta] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    const ctaTimer = window.setTimeout(() => {
      setShowCta(true);
    }, CTA_SAFETY_TIMEOUT_MS);

    const video = videoRef.current;
    if (!video || videoFailed) {
      return () => window.clearTimeout(ctaTimer);
    }

    let rafId = 0;
    const readyTimer = window.setTimeout(() => {
      if (video.readyState >= 2) {
        setVideoReady(true);
      }
    }, READY_FALLBACK_MS);

    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    if (prefersReducedMotion) {
      const seekFinalFrame = () => {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          video.currentTime = Math.max(0, video.duration - 0.05);
        }
        video.pause();
        setVideoReady(true);
        setShowCta(true);
      };

      if (video.readyState >= 2) {
        rafId = window.requestAnimationFrame(seekFinalFrame);
      } else {
        video.addEventListener("loadeddata", seekFinalFrame, { once: true });
      }
      return () => {
        window.clearTimeout(ctaTimer);
        window.clearTimeout(readyTimer);
        if (rafId) window.cancelAnimationFrame(rafId);
        video.removeEventListener("loadeddata", seekFinalFrame);
      };
    }

    // Reveal immediately via rAF if the video was already decoded from cache before hydration
    if (video.readyState >= 2) {
      rafId = window.requestAnimationFrame(() => {
        setVideoReady(true);
      });
    }

    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        if (video.readyState >= 2) {
          setVideoReady(true);
        }
        setShowCta(true);
      });
    }

    return () => {
      window.clearTimeout(ctaTimer);
      window.clearTimeout(readyTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [videoFailed]);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-screen w-screen overflow-hidden relative select-none bg-[#F1E9DE] focus:outline-none"
    >
      {/* Full-viewport hero shrimp video stage: zero box, zero black flash, watermark scaled off-screen */}
      <div className="fixed inset-0 w-screen h-screen flex items-center justify-center pointer-events-none overflow-hidden">
        {!videoFailed ? (
          <div className="relative aspect-video w-[min(100vw,calc(100vh*16/9))] scale-[1.22] -translate-y-[4vh]">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              preload="auto"
              onLoadedData={() => setVideoReady(true)}
              onPlaying={() => setVideoReady(true)}
              onTimeUpdate={(e) => {
                if (!showCta && e.currentTarget.currentTime >= CTA_REVEAL_SEC) {
                  setShowCta(true);
                }
              }}
              onEnded={() => {
                setVideoReady(true);
                setShowCta(true);
              }}
              style={{
                filter: "brightness(1.035) contrast(1.07) saturate(1.06)",
                maskImage: "radial-gradient(ellipse 92% 88% at 50% 48%, black 74%, transparent 100%)",
                WebkitMaskImage: "radial-gradient(ellipse 92% 88% at 50% 48%, black 74%, transparent 100%)",
              }}
              className={`w-full h-full object-contain object-center transition-opacity duration-300 ${
                videoReady ? "opacity-100" : "opacity-0"
              }`}
            >
              <source src="/videos/shrimp-intro.webm" type="video/webm" />
              <source
                src="/videos/shrimp-intro.mp4"
                type="video/mp4"
                onError={() => {
                  setVideoFailed(true);
                  setVideoReady(true);
                  setShowCta(true);
                }}
              />
            </video>
            {/* Soft feathered corner veil aligned cleanly over the video's bottom-right watermark */}
            <div
              aria-hidden="true"
              className="absolute bottom-0 right-0 w-36 h-28 pointer-events-none"
              style={{
                background: "radial-gradient(circle at 80% 80%, #F1E9DE 60%, transparent 100%)",
              }}
            />
          </div>
        ) : (
          <Image
            src="/images/painterly-shrimp-transparent.png"
            alt="AquaGate watercolor shrimp"
            width={1013}
            height={737}
            unoptimized
            priority
            className="w-[75vw] max-w-[900px] h-auto object-contain -translate-y-[6vh] pointer-events-none select-none"
          />
        )}
      </div>

      {/* Stationary foreground typography & delayed CTA anchored over lower-center (3.9s intro exempt under WCAG 2.2.2) */}
      <div className="fixed inset-x-0 bottom-[7vh] z-10 flex flex-col items-center text-center px-6">
        <h1 className="font-display text-5xl sm:text-6xl text-[#261A14] tracking-tight">AquaGate</h1>
        <p className="font-body text-base sm:text-lg text-[#261A14]/85 mt-2">
          Verified before the net hits the water.
        </p>
        <div className="mt-5 h-[44px] flex items-center justify-center">
          {showCta && (
            <Link
              href="/audit"
              className="inline-flex items-center justify-center bg-[#261A14] text-[#FAF6F0] px-7 py-3 rounded-full text-sm font-medium hover:bg-[#D95D39] focus-visible:outline-2 focus-visible:outline-[#D95D39] focus-visible:outline-offset-2 transition-colors"
            >
              Enter AquaGate →
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
