# AquaGate Accessibility Conformance & Verification Notes

> **Target Standard:** WCAG 2.2 Level A & AA (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`)

---

## 1. Automated & Interactive Axe Verification Scope

Interactive accessibility is verified continuously against the **production Next.js build (`npm run build && npm run start`)** via **Playwright + `@axe-core/playwright`** in [e2e/aquagate.spec.ts](../e2e/aquagate.spec.ts), scanning **every interactive state** rather than only empty static HTML:

1. **Opening Splash Screen (`/`)** — verified `#F1E9DE` warm canvas background, non-looping 3.9s shrimp intro, `prefers-reduced-motion: reduce` static final-frame mode showing the CTA immediately without animation, and high-contrast `"Enter AquaGate →"` link (`#FAF6F0` on `#261A14`, `0` violations).
2. **Required Docs Guide Modal (`role="dialog"`, `aria-modal="true"`)** — focus containment (`Tab` / `Shift+Tab` trap in [AuditModals.tsx](../src/components/audit/AuditModals.tsx)), `Escape` key dismissal restoring trigger focus (`0` violations).
3. **Empty `/audit` Upload Composer** — dropzone landmark labeling, native `webkitdirectory` folder picker & file input accessibility (`0` violations).
4. **Incomplete Dossier Refusal State (`3 of 5` files)** — inline `role="alert"` feedback, WCAG 1.4.3 `>= 4.5:1` CTA button contrast, and WCAG 2.2 `2.5.8` `>= 24×24 CSS px` minimum target sizes on pill Preview / Remove / Re-assign controls (`0` violations).
5. **Live Agent Document Inspection Theater (`role="region"`)** — `aria-live="polite"` sequential agent reasoning rows, high-contrast queued/active states (distinct surface tokens without faded text), and keyboard-focusable (`tabIndex={0}`) scrollable PDF canvas viewport (`0` violations).
6. **Final Verdict Panel (`#verdict-heading`) & QA Sign-Off** — automatic focus move onto `#verdict-heading` (`tabIndex={-1}`, `preventScroll: true`) once an audit completes, color-coded status paired with explicit text badges (`Pass` / `Delay` / `Fail`), labeled QA Reviewer input (`htmlFor="qm-reviewer-input"`), accessible attestation checkbox, expandable FDA refusals drawer (`aria-expanded`, `aria-controls`), and `>= 4.5:1` footer seal text (`0` violations across `EXPORT BLOCKED`, `CLEARED FOR EXPORT`, `DELAY HARVEST`, `HOLD`, and poisoned dossier views).
7. **`/history` Ledger & `/guidelines` Search + SHAPHARI Calculator** — semantic `<th scope="col">` tables, live `Cluster Ponds (N)` numeric input labeling (`htmlFor="shaphari-pond-count"`), and `aria-current="page"` sidebar navigation (`0` violations).

---

## 2. WCAG 2.2.2 Motion Exemption Statement (`/`)

- **Criterion:** WCAG 2.2 Success Criterion 2.2.2 (*Pause, Stop, Hide* — moving, blinking, or scrolling content).
- **Exemption Justification:** The opening splash video (`/videos/shrimp-intro.mp4` / `/videos/shrimp-intro.webm`) plays **once** without `loop` and finishes within **3.9 seconds** (`< 5 seconds`), explicitly qualifying under the WCAG 2.2.2 **5-second auto-stopping media exemption**. Therefore, no visual Pause, Stop, or Skip overlay is placed on top of the painterly splash canvas.
- **Reduced Motion Honor (`prefers-reduced-motion: reduce`):** When a user enables OS/browser reduced motion, [OpeningSplashPage](../src/app/page.tsx) immediately seeks to the settled final frame, pauses the `<video>`, and exposes `"Enter AquaGate →"` right away.

---

## 3. Keyboard Navigation Walkthrough Per Screen

Verified directly inside Chromium Playwright tests and `eslint-plugin-jsx-a11y` static checks (`0` errors):

| Route / Screen | Primary Keyboard Flow Verified | Expected Focus / Assistive Outcome |
| --- | --- | --- |
| `/` (Opening Splash) | `Tab` -> `"Enter AquaGate →"` -> `Enter` | Skips hidden decorations; activates high-contrast link to `/audit` cleanly (immediate under `prefers-reduced-motion`). |
| `/audit` (Modal & Composer) | `Tab` / `Shift+Tab` inside modal -> `Escape`; `Tab` through Upload PDFs / Upload Folder / Slot `<select>` | Focus stays trapped in `role="dialog"` until `Escape`; slot buttons and dropdowns meet `>= 24×24px` target area and announce file names via `aria-label`. |
| `/audit` (Theater & Verdict) | Upload `5/5` -> `Run Audit` -> Automatic focus shift on verdict load -> Expand `Evidence and extraction confidence` -> `"View in document"` -> Tick visual confirmation checkboxes -> `Tab` to QA Reviewer & PDF Download | `#verdict-heading` (`tabIndex={-1}`) receives programmatic focus; provenance table uses semantic `<th scope="col">`, icon+text badges, `>= 24x24px` buttons/checkboxes, keyboard-focusable scrollable feed (`tabIndex={0}`), and `aria-disabled` certificate gate with status message (`0` Axe violations). |
| `/history` (Compliance Ledger) | `Tab` -> `"Skip to main content"` (`#main-content`) -> Status filter buttons -> Soft-Delete / Restore / Export buttons | `<main id="main-content" tabIndex={-1}>` receives skip target focus; semantic `<th scope="col">` table headers expose lot IDs, statuses, and actions cleanly. |
| `/guidelines` (Thresholds & Calculator) | `Tab` -> Jurisdiction tabs -> Search input -> `Cluster Ponds (N)` number field | `aria-label` / `<label htmlFor="shaphari-pond-count">` binds numeric input cleanly; SHAPHARI square-root formula updates sampling count live. |
| `/verify` (Certificate & Source Check) | `Tab` -> Select Certificate PDF -> Code `<textarea>` -> `Verify Code` -> Step 2 `Choose Source Files` | Dedicated labeled inputs (`#verify-cert-pdf-input`, `#verify-code-textarea`, `#verify-source-files-input`), `aria-live="polite"` status banner with icon + text (`VALID`/`TAMPERED`/`UNSIGNED_SERVER`/`MALFORMED`), semantic `<th scope="col">` source match table (`0` Axe violations). |
