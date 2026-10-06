# GreekLab fix 09: publish the site on GitHub Pages

> Save as `docs/fix-09-github-pages.md`. Authored by the team. No content change.

## Problem

The README links to `http://localhost:8000`. On GitHub that link opens nothing, because it points to a server that runs only on the machine of whoever started it. The site should open from GitHub with one click, for anyone with access, with no local server.

The site is static with no build step, and every internal path is relative (`ROOT` in `ui.js` is derived from the module URL), so GitHub Pages can serve the repo as it is, under `https://pieropls.github.io/GreekLab/`.

## 1. Make the repo Pages-ready

1. Add an empty `.nojekyll` at the repo root. Without it, Pages runs Jekyll, which drops files starting with `_` (`explore/_template.html`) and can skip `vendor/` content.
2. Check that no path breaks under the `/GreekLab/` subpath: grep every `href=`, `src=`, `fetch(`, `import`, `url(` and `new URL(` for a leading `/` or a hard-coded host. Fix any you find by making it relative. Report what you checked.
3. Add a test to `tests/bs.test.mjs`: every internal `href` and `src` in every HTML file (and the section links built in `ui.js`) resolves to an existing file or directory with an `index.html`, relative to the page. External `http(s)` links are skipped.

## 2. README

- Under the tagline, add one line: `**Live site:** <https://pieropls.github.io/GreekLab/>`.
- In *Run locally*, keep the command, but write the local address as code, not as a link: `` then open `http://localhost:8000` in your browser ``. Add one sentence: "The link works only while the server above is running on your machine; to browse without it, use the live site."
- Add a short *Publish* section: "The site is served by GitHub Pages from `main` (root). Every push to `main` updates it within a minute or two."

## 3. Push and enable Pages

1. Run the tests, commit (`fix-09: GitHub Pages`), and push `main` to `origin`. Batch 02 has not been pushed yet; this push publishes it too.
2. Enable Pages from the command line if `gh` is installed and authenticated:
   ```sh
   gh api -X POST repos/pieropls/GreekLab/pages -f "source[branch]=main" -f "source[path]=/"
   ```
   If it says Pages is already enabled, check the source with `gh api repos/pieropls/GreekLab/pages`.
3. If `gh` is missing, not logged in, or the call fails, do not work around it. Stop and tell me the exact error, then give me the manual steps: GitHub → repo → *Settings* → *Pages* → *Build and deployment* → Source *Deploy from a branch*, Branch `main`, folder `/ (root)` → *Save*.
4. A private repo can use Pages only on a paid or education plan (GitHub Pro is free with the GitHub Student Developer Pack). If the API answers that Pages is not available for this repository, say so in one line and give me both options: switch to that plan, or make the repo public. Do not change the repo's visibility yourself.
5. Note that the published site is public even if the repo is private.

## 4. Check

Once Pages is live (`gh api repos/pieropls/GreekLab/pages` shows `"status": "built"`, or after two minutes), open `https://pieropls.github.io/GreekLab/` and check: the landing page, Basics, the Explore catalogue, one strategy page (`explore/collar.html`) and one Greek page (`explore/greek.html?s=collar&g=vanna`). Fonts, KaTeX, D3 charts and header links must all work, with no 404 in the network log and no console errors. Use a headless browser if one is available; otherwise fetch each URL with `curl -sI` and check for 200.

Report: files changed, the path audit, the Pages status, and the live URL.
