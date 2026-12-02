# Workspace Guidelines & Rules

## 1. UI & Dialogs (Strict Rule)
- **NEVER use native browser dialogs**: `window.confirm()`, `window.alert()`, `window.prompt()` are strictly prohibited.
- **Confirmation dialogs**: Always use the in-app `<ConfirmDialog />` component from `src/components/ui/ConfirmDialog.tsx`.
- **Alerts / Notifications**: Always use in-app toasts (`src/components/ui/Toast.tsx`).
- **Modals**: Always use custom styled in-app modals (`src/components/ui/Modal.tsx`).

## 2. Version Info & Changelog Maintenance
- **Build & Milestone-Based Versioning**: Versions in `package.json` and the Version Info page (`src/components/settings/VersionInfo.tsx`) represent **actual builds / installer packages or major completed milestones**, NOT individual chat edits or small tweaks.
- **Accumulating Changes**: During ongoing development, features, improvements, and fixes accumulate under the active milestone/build.
- **Release Entry Standards**:
  - Add or update the current version at the top of `RELEASES` in `src/components/settings/VersionInfo.tsx` with `isCurrent: true`.
  - Group related improvements into clear, user-facing release items categorized into `feature`, `improvement`, or `fix`.
  - Include concise, descriptive titles and clear user-facing descriptions explaining the benefit to store operations.

## 3. Sales Forecasting Scope (User Approved)
- Preserve forecasts for 1–6 upcoming months, restocking directions, seasonal planning alerts, and period/year comparisons.
- Fix accuracy and data-quality issues within those capabilities, with explicit limitations and forecast-basis labels.
- Ask the user before changing this page's objective or removing/replacing a major capability. Do not substitute a short-term insights page for the forecasting page without approval.

## 4. Banned Decorative Star / Sparkle Icons (Strict Rule)
- **NEVER use `Sparkles`, `Stars`, or decorative `Star` icons** in buttons, tabs, badges, or UI components across the application (including `lucide-react` `Sparkles` / `Stars`).
- Use clear, functional icons instead (e.g., `Megaphone`, `Send`, `Info`, `TrendingUp`, `Tag`, `CheckCircle2`).

## 5. Development & Testing Environment (Strict Rule)
- **Assume Dev Environment by Default**: Whenever the user says they are **testing** or **developing** a feature locally, assume they are running in the **dev environment** (`npm run dev` / `electron/devBridge.cjs` or unpackaged Electron dev), NOT a packaged Shop PC installer.
- **Respect Cloud Upload Guards in Dev**:
  - In browser dev mode (`electron/devBridge.cjs`), desktop-only cloud sync handlers such as `manager:syncMobileDirectives` (**Sync Phone**) are intentionally disabled (`"Mobile sync requires the desktop Electron app."`).
  - In unpackaged Electron dev (`electron/main.ts` → `isCloudDataUploadBlocked`), uploads to remote Render URLs are intentionally blocked unless targeting `http://localhost` / `http://127.0.0.1` or `ZAIN_POS_ALLOW_DEV_SYNC=1` so dev/test data never overwrites real Shop data on Render.
- **Never instruct the user to click "Sync Phone" or trigger production cloud uploads from dev** when advising how to test changes. Clearly distinguish what works immediately in Cloud/Render vs. what only populates from a packaged Shop PC sync later, and provide dev-safe ways to test locally when needed.

