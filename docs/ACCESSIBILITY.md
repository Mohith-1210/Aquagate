# AquaGate Accessibility Conformance & Verification Notes

> **Target Standard:** WCAG 2.2 Level A & AA (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`)

---

## 1. Automated & Interactive Axe Verification Scope

Interactive accessibility is verified continuously against the **production Next.js build (`npm run build && npm run start`)** via **Playwright + `@axe-core/playwright`** in [e2e/aquagate.spec.ts](../e2e/aquagate.spec.ts), scanning **every interactive state** rather than only empty static HTML:

1. **Opening Splash Screen (`/`)** — verified `#F1E9DE` canvas background, Pause/Play splash animation toggle (`aria-pressed`, WCAG 2.5.3 label-in-name match), `prefers-reduced-motion` static final-frame mode, and delayed `"Enter AquaGate →"` link (`0` violations).
2. **Required Docs Guide Modal (`role="dialog"`, `aria-modal="true"`)** — focus containment (`Tab` / `Shift+Tab` trap in [AuditModals.tsx](../src/components/audit/AuditModals.tsx)), `Escape` key dismissal restoring trigger focus (`0` violations).
3. **Empty `/audit` Upload Composer** — dropzone landmark labeling, native `webkitdirectory` folder picker & file input accessibility (`0` violations).
4. **Incomplete Dossier Refusal State (`3 of 5` files)** — inline `role="alert"` `aria-live="polite"` feedback, WCAG 1.4.3 `>= 4.5:1` CTA button contrast (`#FAF6F0` on `#261A14`), and WCAG 2.2 `2.5.8` `>= 24×24 CSS px` minimum target sizes on pill Preview / Remove / Re-assign controls (`0` violations).
5. **Live Agent Document Inspection Theater (`role="region"`)** — `aria-live="polite"` sequential agent reasoning rows, high-contrast queued/active states (replacing washed-out opacity with distinct surface tokens), and keyboard-focusable (`tabIndex={0}`) scrollable PDF canvas viewport (`0` violations).
6. **Final Verdict Panel (`#verdict-heading`) & QA Sign-Off** — color-coded status paired with explicit text badges (`Pass` / `Delay` / `Fail`), labeled QA Reviewer input (`htmlFor="qm-reviewer-input"`), accessible attestation checkbox, expandable FDA refusals drawer (`aria-expanded`, `aria-controls`), and `>= 4.5:1` footer seal text (`0` violations).
7. **`/history` Ledger & `/guidelines` Search + SHAPHARI Calculator** — semantic `<th scope="col">` tables, live `Cluster Ponds (N)` numeric input labeling (`htmlFor="shaphari-pond-count"`), and `aria-current="page"` sidebar navigation (`0` violations).

---

## 2. Keyboard & Screen-Reader Navigation Checks Performed

Verified directly inside Chromium Playwright assertions and component design (`eslint-plugin-jsx-a11y` enforced at `0` errors):

- **Skip Link:** Keyboard `Tab` on every shell route activates `"Skip to main content"` (`href="#main-content"`) cleanly targeting `<main id="main-content" tabIndex={-1}>`.
- **Splash Motion Control:** Focusing the top-right `Pause animation` button and pressing `Space` pauses `/videos/shrimp-intro.mp4` and flips `aria-pressed="true"` + visible label `"Play animation"`.
- **Modal Dialog Keyboard Flow:** `Escape` closes [RequiredDocsGuideModal](../src/components/audit/AuditModals.tsx) cleanly and restores focus cleanly to the composer trigger; background scroll is contained cleanly within modal borders.
- **Form & Control Labeling:** Every `<select>` slot override, `<input type="number">` SHAPHARI calculator, and `<input type="text">` QM Reviewer field carries explicit `aria-label` or associated `<label htmlFor>`.
