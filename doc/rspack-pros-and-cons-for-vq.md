# Rspack in ViziQuer: pros and cons

Status as of 2026-12-30. Rspack is merged into `development` (PR #56, merge commit `3fdfe341`), and the Docker image built with it is published to ghcr.io.

Setup: Meteor 3.6.4 with its `rspack` package 1.4.0 (`@rspack/core` 2.2.7, `@meteorjs/rspack` 3.0.0).

## Bottom line

Rspack works for ViziQuer. Every check we ran gave the same result as before the switch; most UI flows were checked automatically, plus a manual smoke test. Users notice no difference, and builds are not meaningfully faster. The main gains are keeping up with where Meteor is heading and catching bugs at build time. The main loss is hot updates for Blaze templates in development. Switching also changed a few JavaScript and CSS behaviors that code now has to respect.

## What the switch involved

- **Client entry point.** Rspack does not load files on its own, as Meteor's eager loading did. `client/main.js` (`meteor.mainModule.client`) now imports `client/` and `libs/` in the order Meteor used to load them.
- **Translations.** `client/main.js` registers `libs/i18n/*.i18n.json` with `i18n.addTranslations`, which universe:i18n's compiler used to do.
- **CSS.** Meteor still compiles `client/css/` (listed under `meteor.modules`), because of its relative `url()` paths into `public/`. Meteor also still compiles the Blaze `.html` templates. Rspack bundles the JavaScript.
- **`complexTable.js`.** A CSS import returns nothing under Rspack; Meteor returned the `<style>` element. Reading `.textContent` from it crashed the whole client bundle. The file now gets the stylesheet's text with a `?raw` import.
- **Strict mode.** Rspack treats files with `import`/`export` as strict code, where assigning to an undeclared name throws. We fixed 9 such assignments in 5 files. One of them (`_EDITOR` in `diagram.js`) left the diagram page on screen after navigating away.
- **Dev error overlay.** By default, the dev server shows every uncaught error as a full-screen box. `rspack.config.js` limits it to build errors, so runtime errors go only to the console, as before.
- **Bug in `sparql_form.js`, predating Rspack.** In a project without a schema, the SPARQL editor was never created. Rspack's error overlay made the error visible; it is now fixed.
- **Express on the server.** Rspack bundles the server code too. Bundled, Express's template-engine loader (`require(mod)`, which ViziQuer never uses) gave a "Critical dependency" warning. `rspack.config.js` now leaves Express out of the bundle (`Meteor.compileWithMeteor(['express'])`), so Meteor loads it from `node_modules` at run time, as before.
- **Ignore lists.** The generated output (`_build/`, `.rsdoctor`) is added to `.gitignore`, the linter ignores, and `.dockerignore`.

## Pros

- **Following Meteor's direction.** Rspack is the bundler Meteor is moving app code to. Future Meteor releases are likely to assume it, so switching now spreads the migration work out instead of forcing it later.
- **Broken imports caught at build time.** Several files imported collections that `collections.js` didn't define: `Contacts`, `CloudFiles`, `Sections`, `Documents`, `Views`, `FileUploads`, `DataMetaData`, `ViewFilter`, `ViewUser`, `DataLinks` and `DataNodes`. Without Rspack these were silently `undefined`; Rspack warned about them on every build. They are defined again in `collections.js` (commit `ea13a3a0`), until we decide whether to deprecate them.
- **Bugs caught by strict mode.** Fixing the assignments exposed real bugs:
  - **Misspellings:** `cmd` in `RelativeLineto.toString`, `disrim` for `discrim`, and `size` for `info.size`.
  - **Undeclared loop variables:** these were shared globals, so two functions could overwrite each other's `i`.
  - **An accidental global:** `_EDITOR`.
- **Explicit load order.** `client/main.js` shows what the client loads, and in which order. Before, this followed from Meteor's eager-loading rules for file names and folder depth.
- **Standard bundler features:**
  - webpack/Rspack loaders and plugins
  - `?raw` and asset imports
  - tree shaking and code splitting
  - bundle analysis with Rsdoctor

## Cons

- **No hot updates for Blaze.** Before the switch, `hot-module-replacement` and `blaze-hot` updated templates in place. Rspack's setup turns hot updates off when Blaze is used, so editing a template or its code reloads the whole page and loses the editor state. This is the biggest day-to-day cost.
- **No speed gain.** A production `meteor build` takes 18 s, against 21 s without Rspack (warm caches). The client JavaScript is the same size.
- **JavaScript behaves differently from what Meteor allowed:**
  - Assigning to an undeclared name throws instead of creating a global.
  - Other sloppy-mode habits, such as relying on `this` being `window` inside a plain function, fail only when that code runs.
  - A CSS import gives no value.
  - Older code and copied snippets may depend on Meteor's behavior.
- **More to maintain by hand:**
  - New top-level files in `client/` or `libs/` must be imported in `client/main.js`.
  - A new translation file must be registered there.
  - `rspack.config.js` is read only at startup, so a change to it needs a restart.
- **More moving parts:**
  - **Two compilers:** Meteor compiles templates and `client/css/`, Rspack the JavaScript.
  - **More npm devDependencies:** `@rspack/core`, `@rspack/cli`, `@rspack/dev-server`, `@meteorjs/rspack`, `@rsdoctor/rspack-plugin`, `@swc/core`, `@rspack/plugin-react-refresh` and `react-refresh`. They added about 2,000 lines to `package-lock.json`.
  - **More in development:** a separate dev-server port and a generated `_build/` folder, whose files contain absolute local paths.
- **The Docker build needs devDependencies.** Rspack runs during `meteor build`, so the image build must install devDependencies. meteor-base's `npm ci` does install them, but switching it to `--omit=dev` or `NODE_ENV=production` would break the build.
- **Young integration.** We hit several quirks in `@meteorjs/rspack` and Rspack's defaults:
  - A rule without `test` is merged into the JavaScript rules.
  - The error overlay's default changes as soon as any one of its options is set.
  - JSON files are imported as plain data, so universe:i18n's compiler no longer registers them.
  - Each quirk took debugging that the Meteor bundler never needed.
- **Warnings about code that never runs.** `parseOwl.js` and `parseShacl.js` call `$rdf.bnode()` only if `$rdf.blankNode` is missing. rdflib has `blankNode` and no `bnode`, so the fallback never runs, but every build still shows two warnings about it.
- **CSS order changed.** The two stylesheets imported from JavaScript (`multicardinal-table` and `.iri`) are now bundled, and load before the CDN stylesheets (font-awesome, yasqe, yasr) instead of after them. This could affect the SPARQL editor or results styling.

## Measurements

| Check | Without Rspack | Rspack (dev) | Rspack (Docker image) |
|---|---|---|---|
| Blaze templates | 303 | 303 | 303 |
| Routes | 19 | 19 | 19 |
| Translation keys (en, lv) | 244, 244 | 244, 244 | 244, 244 |
| First signup creates both tools | yes | yes | yes |
| Diagram editor opens (canvases) | 6 | 6 | 6 |
| Configurator, profile, leaving the editor | OK | OK | OK |
| Diagram in a project with a schema | OK | OK | OK |
| Production `meteor build` | 21 s | n/a | 18 s |
| Client JavaScript | 6.1 MB | n/a | 6.0 MB |
| Whole server bundle | 529 MB | n/a | 541 MB |

Lint counts did not change at the time of the switch (ESLint 124, Biome 84). ESLint has since been removed; Biome is the only linter.

## Not yet checked

- running queries against an endpoint (generation, execution, paging)
- OWLGrEd import and export
- drawing and editing elements in the editor
- SPARQL editor and results styling, given the changed CSS order
- the public diagram page that `/api/public-diagram` links to: in headless tests with Rspack it stayed on "Loading"; not yet compared without Rspack

## Follow-ups

1. Decide on the two fixes that would change behavior: `disrim` → `discrim` (`IntersectionUtilities.js`) and `size` → `info.size` (`line_routing_graphInfo.js`). Both are commented out for now, which keeps the old behavior.
2. Decide whether the collections re-added in `ea13a3a0` are still needed, or remove them along with the code that uses them. Optionally drop the `$rdf.bnode()` fallback in `parseOwl.js` and `parseShacl.js`, which removes the last two build warnings.
3. Manually test the flows listed under "Not yet checked".
4. Biome's `noUndeclaredVariables` rule already catches assignments that now throw, but not in the files Biome ignores, such as `generateSQL.js`, where two of the strict-mode fixes were. Consider checking those files for undeclared names too.

## Backing out

Reverting merge commit `3fdfe341` restores the Meteor bundler. Most of the strict-mode fixes and the `sparql_form.js` guard are worth keeping either way: they are correct without Rspack too.
