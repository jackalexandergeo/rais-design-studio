# Handoff (2026-12-25)

Read `docs/tours-spec.md` first: it is the contract for tours, the viewer and the site.

## What this repo is
- `apps/web`: the studio's website (Next.js 15 static export, Tailwind). Home (Works / Contact / About), privacy,
  `/project/[slug]/`, and `/studio/` (browser-only editor for projects and tours; JSON export/import).
- `packages/viewer`: `@rais/viewer`, the three.js walkthrough component: tours, Preview pop-up, hover preview.
- Projects are JSON files in `apps/web/content/projects/`. A project needs no model; without one its page shows
  its drawing (`apps/web/lib/renderMap.ts`) or `cover`. Only `sample-house` has a model (buildingSMART, CC BY 4.0).

## Run and check
- `pnpm --filter @rais/web dev` (port 3000) or `pnpm --filter @rais/web build` → `apps/web/out`.
- `pnpm -r typecheck`, `pnpm test` (unit), `pnpm test:e2e` (Playwright against `apps/web/out`; build first).
- E2E renders in software (1–2 fps here, slower in CI): run it once at the end, in the background.
- `pnpm e2e:quick` is the old renderer suite; it needs the local-only project `local-revit-sample`
  (git-ignored model in `apps/web/public/models/local/`) and never runs in CI.

## CI and hosting
- `.github/workflows/ci.yml`: checks on every push; E2E on non-draft PRs and main; deploy to GitHub Pages from main.
- Pushing the workflow file needs SSH (`git push git@github.com:…`): the `gh` token has no `workflow` scope.
- Public site: `https://jackalexandergeo.github.io/rais-design-studio/`. The public repo has a clean history;
  the full history (which contains model files that must not be published) is in `rais-design-studio-private`.

## Known limits
- The automatic tour's first stop (north) looks at the side of the sample model's terrain slab.
- Outside stops need ground to stand on in the studio editor (no fly mode).
- The studio's name beside the logo is hidden under 640 px.
- Cross-page click animation: Chrome, Edge, Safari; Firefox just loads the page.
- Open content questions are `TODO (with Farhan)` comments in `apps/web`.
- Earlier site folder, untouched: `~/dev/rais-design-studio`.
