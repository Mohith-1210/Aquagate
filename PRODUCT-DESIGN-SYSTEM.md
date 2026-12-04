# AquaGate — Product Design System

> **Hackathon Context:** PromptWars × NARAYANA! (Narayana Engineering College, Nellore, Andhra Pradesh, India) — Theme: *Agentic AI & Smart Automation*
> **Design Inspiration:** Warm-canvas editorial architecture inspired by `DESIGN.md` (cream/terracotta editorial rhythm, serif-display + humanist-sans + monospace typography, hairline surface elevation) synthesized with UI/UX Pro Max accessibility, responsive, and table/chart guidelines.

---

## 1. Product Design Direction

AquaGate is a **pre-harvest seafood export compliance gate** operated by QA Managers and aquaculture cluster coordinators before pond harvest and packing. Unlike generic dark-neon AI dashboards, the interface treats regulatory verification like a **high-stakes editorial inspection ledger**: every µg/kg measurement, PDF page citation, SHAPHARI withdrawal date, and human QA sign-off carries unmistakable typographic authority, calm coastal warmth, and instant verdict clarity.

---

## 2. Selected Visual Style & Rationale

- **Style:** **Warm Coastal Editorial** — tactile coffee-and-sand surfaces paired with crisp technical monospace data and shrimp-shell terracotta highlights.
- **Why it fits:**
  - Seafood QA managers spend hours cross-checking dense lab PDFs and regulatory tables; a warm beach-sand/cream linen canvas reduces visual fatigue while providing **AAA contrast** against deep espresso ink.
  - Shrimp-shell terracotta (`#D95D39`) connects directly to the coastal aquaculture domain while keeping semantic status verdicts (`Sage-Emerald`, `Ochre-Amber`, `Rust-Crimson`) distinct and color-blind-safe via explicit icons and textual badges.

---

## 3. Color System (Exact Hex Tokens)

### Canvas & Surface Hierarchy
| Token | Hex | Role |
|---|---|---|
| `--bg-canvas` | `#F5EFE6` | Primary Warm Beach Sand page background |
| `--bg-canvas-deep` | `#EFE6D8` | Secondary Beige sand band / inset tray |
| `--bg-surface` | `#FAF6F0` | Elevated Soft Cream Linen cards & panels |
| `--bg-surface-hover` | `#F2E9DC` | Subtle warm hover state on interactive rows |
| `--border-hairline` | `#D9CBB8` | Sand-dune 1px structural borders & dividers |
| `--border-strong` | `#BFA98E` | Focused inputs and active card outlines |

### Ink & Structural Anchors
| Token | Hex | Role | Contrast vs `#FAF6F0` |
|---|---|---|---|
| `--ink-espresso` | `#2B1E17` | Headlines, primary nav, critical data | ~13.8:1 (AAA) |
| `--ink-roasted` | `#4A3528` | Body copy, labels, table text | ~9.4:1 (AAA) |
| `--ink-muted` | `#745B4B` | Secondary captions, PDF metadata | ~5.2:1 (AA+) |
| `--ink-subtle` | `#9A8272` | Placeholders, disabled labels | Decorative/non-critical |

### Brand & Semantic Accents
| Token | Hex | Tint Surface | Role |
|---|---|---|---|
| `--accent-terracotta` | `#D95D39` | `#FCECE7` | Signature brand mark, active workflow step, primary CTA |
| `--accent-terracotta-hover` | `#B84727` | — | Active/hover primary CTA |
| `--status-release` | `#2E6F5E` | `#E6F2EE` | Coastal Sage-Emerald — Lot Release / Pass |
| `--status-delay` | `#C88420` | `#FBF2E1` | Warm Ochre-Amber — Delay & Re-Sample / Warning |
| `--status-hold` | `#B63A2E` | `#FBE9E7` | Deep Rust-Crimson — Hard Hold / MRL Breach |

---

## 4. Typography & Font Hierarchy

- **Display / Editorial Serif (`--font-serif`):** `Newsreader` (Google Fonts) — used for Hero, View Titles, and Verdict Headings (`font-weight: 500`, tight tracking `-0.02em`) to give regulatory decisions editorial gravitas.
- **UI & Body Sans (`--font-sans`):** `Plus Jakarta Sans` (Google Fonts) — humanist proportions for navigation, buttons, explanations, and form controls.
- **Technical Data Monospace (`--font-mono`):** `JetBrains Mono` (Google Fonts) — mandatory for **all** `µg/kg` measurements, legal thresholds, CAA Farm IDs (`AP-NLR-...`), Lot IDs (`NLR-2026-...`), day counts, and timestamps (`tabular-nums`).

| Role | Font | Size | Weight | Line Height |
|---|---|---|---|---|
| Splash Headline | Newsreader | `clamp(2.25rem, 4vw, 3.5rem)` | 500 | 1.08 |
| Page View Title | Newsreader | `clamp(1.625rem, 2.5vw, 2.25rem)` | 500 | 1.15 |
| Section Heading | Plus Jakarta Sans | `1.125rem` (`18px`) | 600 | 1.35 |
| Card Title | Plus Jakarta Sans | `0.95rem` (`15px`) | 600 | 1.4 |
| Body Copy | Plus Jakarta Sans | `0.9375rem` (`15px`) | 400 | 1.6 |
| Lab / Threshold Data | JetBrains Mono | `0.875rem` (`14px`) | 500 | 1.45 |
| Eyebrow / Badge | JetBrains Mono | `0.75rem` (`12px`) | 600 | 1.2 |

---

## 5. Spacing Scale

4px base grid:
- `4px` (`--space-1`): tight icon-label gap
- `8px` (`--space-2`): chip/badge padding, inline group gap
- `12px` (`--space-3`): stacked form rows
- `16px` (`--space-4`): compact card padding & grid gutters
- `24px` (`--space-6`): standard card padding & panel gaps
- `32px` (`--space-8`): major workflow section separation
- `48px` (`--space-12`): top/bottom page canvas breathing room

---

## 6. Border Radius & Shadow System

- **Radius:** `6px` (inline tags/inputs), `10px` (buttons & tabs), `14px` (editorial cards & matrix containers), `9999px` (status pills).
- **Elevation (Color-Block & Hairline First):**
  - Default cards rely on `#FAF6F0` against `#F5EFE6` with `1px solid #D9CBB8` — no heavy drop shadows.
  - Raised interactive panels / active splash frame use a whisper-soft warm espresso shadow: `0 8px 24px -8px rgba(43, 30, 23, 0.08)`.

---

## 7. Component Styling Rules (Customized shadcn/ui)

- All shadcn/ui CSS variables in `globals.css` are mapped directly to the Espresso/Sand/Terracotta tokens (`--background`, `--card`, `--foreground`, `--primary`, `--border`, `--ring`).
- **Buttons:** Primary CTA uses `#D95D39` (`#B84727` hover) with `#FAF6F0` text and `2px` espresso focus ring; secondary buttons use `#FAF6F0` with `#D9CBB8` border and `#2B1E17` ink.
- **Tables (Audit Trail & MRL Matrix):** Semantic `<Table>` components with `#EFE6D8` sticky/header rows, hairline `#D9CBB8` row dividers, tabular monospace IDs, and accessible `aria-sort` / filter controls.
- **Badges:** Never color-only — every `Release`, `Delay`, and `Hold` pill pairs its semantic color with a crisp Lucide icon (`CheckCircle2`, `ClockAlert`, `ShieldAlert`) and uppercase label.
- **No emojis as UI icons:** Exclusively Lucide SVG icons across the entire UI.

---

## 8. Interaction & Animation Guidelines

1. **Opening Painterly Shrimp Splash:**
   - Full-viewport warm sand stage (`#F5EFE6`) featuring a custom **SVG painterly/ink-watercolor shrimp illustration** with layered organic brushstrokes, terracotta wash gradients, fluid swimming antenna/tail-fan motion, and subtle coastal contour ripples.
   - Displays the strictly **1-sentence signature line**: *"Verified before the net hits the water."*
   - Offers a crisp `"Enter Compliance Gate"` button (plus auto-focus keyboard access and instant skip) that smoothly dissolves the splash into the main 3-step workspace.
2. **Living Coastal Backdrop:**
   - Behind the main workspace (`pointer-events-none`, `z-0`), a subtle `5%` opacity painterly shrimp silhouette and slow-drifting sand/water contour lines glide quietly without ever competing with foreground readability.
3. **4-Agent Pipeline Choreography:**
   - Running verification streams through Agent 1 → Agent 2 → Agent 3 → Agent 4 sequentially (`~350ms` per stage) with crisp deterministic step receipts, expandable PDF page-cited snippets, and instant verdict calculation.
4. **Reduced Motion:**
   - `@media (prefers-reduced-motion: reduce)` halts ambient drift and renders static final states cleanly.

---

## 9. Responsive Design Rules

- **Breakpoints tested:** `1440px` (wide desktop 12-col split), `1024px` (compact desktop), `768px` (tablet 2-col / stacked intake), `375px` (mobile single-column, scrollable market matrix, full-width sign-off CTAs).
- Minimum `44×44px` touch targets for mobile workflow tabs, demo lot buttons, and sign-off controls.
- Zero horizontal page overflow (`overflow-x-hidden` on canvas, responsive table containers).

---

## 10. Accessibility Requirements

- **Contrast:** Espresso `#2B1E17` on Cream Linen `#FAF6F0` (~13.8:1) and Roasted `#4A3528` on Sand `#F5EFE6` (~8.6:1) exceed WCAG AA/AAA.
- **Keyboard & Focus:** Visible `2px solid #2B1E17` (`outline-offset: 2px`) focus rings on every interactive control; tab navigation across the 3 core views and PDF evidence drawers.
- **Screen Readers:** `role="status"` / `aria-live="polite"` for agent verification progress and QA sign-off confirmation banners; `aria-hidden="true"` on decorative painterly shrimp SVG layers.
