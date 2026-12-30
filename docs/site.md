# GitHub Pages site

`site/index.html` is a single static page with four tabs:

| Tab | Shows | Reads |
|---|---|---|
| Extension | What the extension does, the `.vsix` download, install steps, its settings | `extension.json` (copy of `extension/package.json`) |
| HTML report | Elements, attributes and global attributes VS Code is missing | `latest.json` (copy of `reports/latest.json`) |
| CSS report | Properties, at-rules, selectors, and built-in properties with an empty description | `latest.json` |
| What's changed | Each extension version, newest first: the items it added, updated (level or browser support) and removed compared with the version before | `changes.json`, built from `extension/CONTENTS.md` at each `v*` tag, plus the working tree when its version isn't tagged yet |

Both report tabs show P1 and P2 by default, with a priority filter (P1, P2 or P3 alone, or all) and a name search.

## Build and preview

```powershell
npm run build-site
npx -y serve _site
```

`build-site` writes `_site/` (not committed): the page, the three JSON files, and `web-spec-additions.vsix` packaged from `extension/` as it is now. Run `npm run build-extension` first if the additions changed. Opening `site/index.html` straight from disk doesn't work, because the page fetches its data.

## Publish

`.github/workflows/pages.yml` runs `build-site` and deploys `_site/` on every push to `main` that touches `site/`, `reports/latest.json` or `extension/`, and once a day. You can also run it by hand from the Actions tab.

One-time setup: **Settings → Pages → Source: GitHub Actions**. Pages on a private repo needs a paid GitHub plan, and the published site is public.

The same workflow publishes new extension versions to the Marketplace. It signs in with [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension), so there is no token to store or renew. On the [publisher page](https://marketplace.visualstudio.com/manage/publishers/arronei), open **Trusted Publishing**, expand **Create** and enter:

| Field | Value |
|---|---|
| Policy name | `vscode-syntax` |
| Repository owner | `arronei` |
| Repository name | `vscode-syntax` |
| Workflow filename | `pages.yml` |
| Environment | leave empty |

## Status badges

The README's Status table. `build-site` draws one SVG per badge to `_site/badges/`, in shields.io's flat style, and the README shows the published copies. They don't come from shields.io: GitHub shows README images through its image proxy, which on 2026-12-07 timed out on every shields.io badge on GitHub, but reaches Pages.

| Badge | Green | Yellow / red |
|---|---|---|
| Pages | Last run of the workflow passed, so the site matches `main` | Last run failed (GitHub's own badge, only visible to people with repo access) |
| gap report | `reports/latest.json` is under 7 days old | Yellow under 30 days, red after |
| Data packages, one per entry in the report's `sources` | The report used the latest npm release | `used → latest` |
| VS Code data | The report used the language-service releases VS Code stable installs now | `used → current` VS Code version: a rerun would compare against newer data |
| Upstream repos, vscode-custom-data and mdn/data | No commits on upstream's default branch since the report | Number of new commits |

The daily run is what moves them: it reruns the gap report on the latest data and commits it, then the comparisons are made at build time. So between daily runs a badge only goes yellow when something new comes out. A lookup that fails gives a grey "unknown" badge and doesn't stop the deploy. Pages serves each badge with a 10-minute cache.

## Changes

- **Marketplace link:** when the extension is published, replace the "not published yet" box in the Extension tab with the Marketplace link.
- **New report tab** (e.g. JavaScript): add a tab button, an empty `<section role="tabpanel">` and an entry in `REPORTS` listing the gap report categories it shows.
