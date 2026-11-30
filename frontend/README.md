# SBML4Humans frontend

The Vue 3 application of [SBML4Humans](https://sbml4humans.de), the interactive report of SBML models. It renders the typed report the backend api in `../backend` serves. The documentation of the application is at [matthiaskoenig.github.io/sbml4humans](https://matthiaskoenig.github.io/sbml4humans/), the repository layout, the docker compose setup, the checks, the branches and the releases are in [`docs/development.md`](../docs/development.md).

The desktop report defaults to **Explore**, a dark workspace with Network and Details above Tables and Equations. Selecting an object opens its inspector. Controls and section selectors live in the panel headings, with one shared column divider and independent table/equation heights. Use the app bar to search report elements, equations, annotations and available validation findings, switch the theme or open a focused layout. The funnel beside search filters rows and equations and dims unrelated graph content; clearing the query restores the full views. On narrow screens, **Explore** starts with the graph and shows the tables during search. See the [report guide](../docs/report.md).

The Examples catalog groups PBPK, Tissue, BioModels and SBML examples, with package facets and links to model repositories and releases. Repository cards resolve the latest stable files before opening a versioned source URL. Add repositories through the [catalog registry](../development/example-catalog/README.md).

## Development

The frontend talks to the backend api on port 1444, so start the backend first:

```bash
cd backend
uv sync
uv run uvicorn sbml4humans.api:api --reload --port 1444
```

The frontend needs node 24 (`.nvmrc`), e.g. with [nvm](https://github.com/nvm-sh/nvm):

```bash
cd frontend
nvm install    # reads .nvmrc, once
nvm use
npm ci
npm run dev
```

The frontend uses the same-origin `/api` path in every build. Vite development and preview proxy it to `http://127.0.0.1:1444` by default. Set `SBML4HUMANS_DEV_API_ORIGIN` on the Vite process to use another API origin. Static production hosts serve `/api` through their own reverse proxy, and `sbml4humans.show` serves the packaged frontend and API together. The development server runs on <http://localhost:3456> and hot reloads on changes. Further scripts:

```bash
npm run build        # type check and production build into dist/
npm run typecheck    # vue-tsc
npm run lint         # eslint and prettier --check
npm run format       # prettier --write
npm run test:unit    # vitest
npm run test:e2e     # playwright against the running backend (npx playwright install chromium once)
npm run types        # regenerate src/types/report.ts and annotation.ts from src/schema/*.schema.json
npm run fixtures     # record tests/fixtures/*.json from the running backend
npm run screenshots  # retake docs/images/*.png against the running backend and the dev server
```

`package-lock.json` is committed and the containers install with `npm ci`, so every build gets the same versions. Commit the changed lock with the change that needed it.

## Layout

- `src/api/`: the fetch client with the error contract and the report types (generated, `npm run types`).
- `src/stores/`: the Pinia stores of the report and the examples.
- `src/report/`: what the report page is built from. `index.ts` is `ReportIndex` (every element by pk, the edges of the link graph), `columns/` the table columns per element type, `search.ts` the table filter, `global-search.ts` the report search, `sort.ts` and `rowWindow.ts` the sorting and the windowing of a large table, `query.ts` and `view.ts` the view state of the report page in the route query, `glossary.ts` the entries behind the explanations on hover and the url of a reference page, `latex.ts` the KaTeX rendering, `notes.ts` the sanitised notes, `limitedList.ts` the lists which are cut off in the inspector, and `context.ts`, `parentReaction.ts`, `text.ts` and `units.ts` the helpers the components share.
- `src/pages/`: home (upload, url, paste), examples, report.
- `src/components/`: `layout/` (app bar, split panes, states), `input/`, `report/` (dashboard, context bar, type bar, search, element tables), `network/` (graph and object navigation), `equations/` (model-aware math and code exports), `inspector/` (attributes per type, links, annotations), `misc/` (math, units, links, notes, xml).
- `src/theme.ts` stores the shared dark or light preference and applies it to the app and the dashboard graph.
- `src/data/`: order, labels, colours and icons of the SBML types and the edge kinds.
- `tests/unit/` (vitest with the recorded fixtures), `tests/e2e/` (playwright).

## Technology

- [Vite](https://vite.dev/) 8, [Vue 3](https://vuejs.org/) with `<script setup>` and TypeScript, [Pinia](https://pinia.vuejs.org/), [Vue Router](https://router.vuejs.org/).
- [Tailwind CSS](https://tailwindcss.com/) 4 for the styling with [Lucide](https://lucide.dev/) icons and [Floating UI](https://floating-ui.com/) for the tooltips; the tables, the dropdowns and the tooltip directive are components of the application. [KaTeX](https://katex.org/) renders the math and units, DOMPurify sanitises the notes.
- ESLint, Prettier, `vue-tsc`, Vitest, Playwright.
