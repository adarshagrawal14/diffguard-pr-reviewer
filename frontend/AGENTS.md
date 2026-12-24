# AGENTS.md (frontend)

Applies to `frontend/`. Root `AGENTS.md` rules also apply.

## Stack

React + Vite dashboard. Client-side only, hash routing (`#/...`). Served by nginx in Docker. Uses **GitHub OAuth** session cookies (`credentials: 'same-origin'`) through the `/api` proxy.

## Map

- `src/App.tsx` split-screen GitHub sign-in hero, persistent left sidebar, hash router, theme switcher
- `src/api.ts` typed same-origin API client (`auth`, `stats`, `reviews`, `ai`, `lab`)
- `src/pages/Overview.tsx` bento KPI grid, AI Code Health Score, risk distribution, activity chart
- `src/pages/Reviews.tsx` filterable, paginated account-scoped reviews table with risk badges
- `src/pages/ReviewDetail.tsx` two-column detail view with suggested fixes, **Deep Explain**, **AI Autofix Patch**, and **Ask AI**
- `src/pages/AiStudio.tsx` engine telemetry, AI Workspace Brief + health ring, AI Release Notes, cross-repo AI chat
- `src/pages/AiLab.tsx` Live Diff Review (3 built-in samples + Save to Reviews toggle), Security Audit, Test Generator
- `src/components/` `Badges.tsx` (`StatusBadge`, `SeverityBadge`, `RiskBadge`, `StatTile`, `BarList`), `DailyChart.tsx`
- `src/styles.css` emerald-slate design system (full light & dark theme support)

## Commands (from `frontend/`)

- `npm run dev`
- `npm test`, `npm run test:coverage`, `npm run typecheck`, `npm run build`

## Rules

- Tests use Vitest + React Testing Library. Test behaviour users see, not implementation.
- Node 26's experimental `localStorage` breaks jsdom. Tests use an in-memory Storage. Keep that.
- Keep routing hash-based. nginx has no server-side route fallback to rely on.
- Support light and dark themes. Check both when changing styles.
- Talk to the backend only through `/api` using `credentials: 'same-origin'`. Never store auth tokens in `localStorage`/`sessionStorage` or ship secrets in frontend code.
- Keep coverage floors (`statements: 94`, `branches: 85`, `functions: 88`, `lines: 94`). Don't lower them.
