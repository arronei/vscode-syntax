// Setup, update and the full run. The single steps are the other package.json scripts.
//
//   npm run setup     new machine: clone missing sibling repos, install and compile them, then update
//   npm run update    before a run: latest data sources, fetch upstream in the sibling repos and level their mains
//   npm run all       gap-report, refresh-additions, build-extension, check-vscode
//   npm run build-site   the GitHub Pages site, in _site/
//
// Also used by the step scripts: `warn` (last update more than STALE_HOURS old) and `archive` (dated copy of the
// gap report, plus what changed). Uses only Node built-ins, so setup works before npm install.
import fs from 'fs';
import path from 'path';
import { execSync, execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const parent = path.dirname(root);
const readJSON = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;
function sh(cmd, cwd = root) {
  console.log(`\n> ${cmd}${cwd === root ? '' : `   (in ${path.relative(parent, cwd)})`}`);
  try { execSync(cmd, { cwd, stdio: 'inherit' }); } catch (e) { console.error(`\nfailed: ${cmd}`); process.exit(e.status || 1); }
}

// TODO: arronei: fork owner hard-coded, this is a personal repo. Make it an argument if someone else sets it up.
const SIBLINGS = [
  { dir: 'vscode-custom-data', fork: 'arronei/vscode-custom-data', upstream: 'microsoft/vscode-custom-data', npm: 'web-data' },
  { dir: 'mdn-data', fork: 'arronei/mdn-data', upstream: 'mdn/data', npm: '.' },
  { dir: 'vscode-css-languageservice', fork: 'arronei/vscode-css-languageservice', upstream: 'microsoft/vscode-css-languageservice', npm: '.', compile: true },
  { dir: 'vscode-html-languageservice', fork: 'arronei/vscode-html-languageservice', upstream: 'microsoft/vscode-html-languageservice', npm: '.', compile: true },
  // TODO: arronei: no npm install, nothing here runs mdn/content's tooling. Partial clone, the full history is GBs.
  { dir: 'mdn-content', fork: 'arronei/mdn-content', upstream: 'mdn/content', clone: '--filter=blob:none' },
];
const DATA = ['@mdn/browser-compat-data', '@webref/css', '@webref/elements', 'browser-specs', 'mdn-data', 'web-features'];
const PIPELINE = ['gap-report', 'refresh-additions', 'build-extension', 'check-vscode'];
const STAMP = path.join(root, '.last-update');
const STALE_HOURS = 12;
const github = (repo) => `https://github.com/${repo}.git`;

function setup() {
  for (const s of SIBLINGS) {
    const dir = path.join(parent, s.dir);
    if (!fs.existsSync(dir)) sh(`git clone ${s.clone ? s.clone + ' ' : ''}${github(s.fork)} ${s.dir}`, parent);
    if (!execSync('git remote', { cwd: dir, encoding: 'utf8' }).split(/\s+/).includes('upstream')) sh(`git remote add upstream ${github(s.upstream)}`, dir);
    if (s.npm) sh('npm install', path.join(dir, s.npm));
    if (s.compile) sh('npx tsc -p ./src', dir); // just the build the checks need; the repo's `compile` also lints
  }
  sh('npm install');
  update();
}

function update() {
  for (const s of SIBLINGS) {
    const dir = path.join(parent, s.dir);
    if (!fs.existsSync(dir)) { console.warn(yellow(`missing ../${s.dir}: run "npm run setup"`)); continue; }
    sh('git fetch -q upstream', dir);
    // the fork's main mirrors upstream, on GitHub and here; our work lives on PR branches rebased onto it.
    // Fast-forward only, so a main with commits of its own stops the update instead of being overwritten.
    sh('git push -q origin upstream/main:refs/heads/main', dir);
    const onMain = execFileSync('git', ['branch', '--show-current'], { cwd: dir, encoding: 'utf8' }).trim() === 'main';
    sh(onMain ? 'git merge -q --ff-only upstream/main' : 'git fetch -q . upstream/main:main', dir);
  }
  const versions = () => Object.fromEntries(DATA.map((p) => [p, fs.existsSync(path.join(root, 'node_modules', p)) ? readJSON(path.join(root, 'node_modules', p, 'package.json')).version : undefined]));
  const before = versions();
  sh(`npm install -D ${DATA.map((p) => `${p}@latest`).join(' ')}`);
  const after = versions();
  const major = (v) => v?.split('.')[0];
  const changed = DATA.filter((p) => before[p] !== after[p]);
  console.log(changed.length
    ? '\nData sources updated:\n' + changed.map((p) => `  ${p} ${before[p] ?? '-'} → ${after[p]}${major(before[p]) !== major(after[p]) ? yellow('  major version: watch the next run for errors') : ''}`).join('\n')
    : '\nData sources already current.');
  fs.writeFileSync(STAMP, JSON.stringify({ at: new Date().toISOString(), versions: after }, null, 2) + '\n');
}

function warn() {
  if (process.env.VSCODE_SYNTAX_WARNED) return; // `all` already warned
  const at = fs.existsSync(STAMP) ? new Date(readJSON(STAMP).at) : undefined;
  const hours = at ? (Date.now() - at) / 36e5 : Infinity;
  if (hours > STALE_HOURS) console.warn(yellow(`\n⚠ ${at ? `Last update was ${Math.round(hours)} hours ago (${at.toISOString().slice(0, 10)})` : 'No update has been run on this machine'}. Run "npm run update" first for current data.\n`));
}

function all() {
  warn();
  process.env.VSCODE_SYNTAX_WARNED = '1';
  for (const step of PIPELINE) sh(`npm run ${step}`);
  console.log('\nNext: look over the results, see docs/review-results.md');
}

// Keep a dated copy of reports/latest.json and list what changed since the previous dated report.
function archive() {
  const dir = path.join(root, 'reports');
  const latest = readJSON(path.join(dir, 'latest.json'));
  const name = `gap-report-${latest.generatedAt.slice(0, 10)}.json`;
  const prev = fs.readdirSync(dir).filter((f) => /^gap-report-\d{4}-\d\d-\d\d\.json$/.test(f) && f < name).sort().at(-1);
  fs.copyFileSync(path.join(dir, 'latest.json'), path.join(dir, name));
  console.log(`\nsaved reports/${name}`);
  if (!prev) return;
  const old = readJSON(path.join(dir, prev));
  const lines = [];
  for (const k of Object.keys(latest.gaps)) {
    const was = new Set((old.gaps[k] || []).map((e) => e.name));
    const now = new Set(latest.gaps[k].map((e) => e.name));
    for (const e of latest.gaps[k]) if (!was.has(e.name) && e.priority !== 'P3') lines.push(`  new   ${e.priority} ${e.name}`);
    for (const e of old.gaps[k] || []) if (!now.has(e.name)) lines.push(`  gone  ${e.priority} ${e.name}`);
  }
  console.log(`\nP1/P2 changes since ${prev}:\n${lines.join('\n') || '  none'}`);
}

// The GitHub Pages site in _site/: site/index.html, the data it reads, the packaged extension, and the README badges.
// .github/workflows/pages.yml runs this on every push to main, and daily so the badges stay current.
async function site() {
  const out = path.join(root, '_site');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out);
  fs.copyFileSync(path.join(root, 'site', 'index.html'), path.join(out, 'index.html'));
  fs.copyFileSync(path.join(root, 'reports', 'latest.json'), path.join(out, 'latest.json'));
  fs.copyFileSync(path.join(root, 'extension', 'package.json'), path.join(out, 'extension.json'));
  fs.writeFileSync(path.join(out, 'changes.json'), JSON.stringify(changes()) + '\n');
  sh(`npx -y @vscode/vsce@4 package --skip-license --baseContentUrl https://github.com/arronei/vscode-syntax/blob/main/extension --out ${JSON.stringify(path.join(out, 'web-spec-additions.vsix'))}`, path.join(root, 'extension'));
  await badges(path.join(out, 'badges'));
  console.log(`\nsite written to _site/. Preview: npx -y serve _site`);
}

// The What's changed tab: each extension version against the one before, from the item tables in extension/CONTENTS.md
// at its v* tag. The release step tags a new version after this runs, so an untagged version comes from the working
// tree. Needs the tags, so the workflow checks out with fetch-depth 0.
function changes() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  // { section: { name: { column: value } } }. Leaves out Source: moving an item to another additions file isn't a change.
  const items = (md) => {
    const out = {};
    let section, cols;
    for (const line of md.split(/\r?\n/)) {
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      if (line.startsWith('## ')) out[(section = line.slice(3))] = {};
      else if (section && cells[0] === 'Name') cols = cells;
      else if (section && cells[0]?.startsWith('`')) out[section][cells[0].slice(1, -1)] = Object.fromEntries(cols.map((c, i) => [c, cells[i]]).slice(1).filter(([c]) => c !== 'Source'));
    }
    return out;
  };
  const versions = git('tag', '-l', 'v*', '--sort=v:refname').split('\n').filter(Boolean)
    .map((tag) => ({ version: tag.slice(1), date: git('log', '-1', '--format=%cs', tag), notes: git('log', '-1', '--format=%s', tag), md: git('show', `${tag}:extension/CONTENTS.md`), report: git('show', `${tag}:reports/latest.json`) }));
  const { version } = readJSON(path.join(root, 'extension', 'package.json'));
  if (!versions.some((v) => v.version === version)) {
    const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
    versions.push({ version, date: new Date().toISOString().slice(0, 10), notes: git('log', '-1', '--format=%s'), md: read('extension/CONTENTS.md'), report: read('reports/latest.json') });
  }
  // The gap report at each version says why an item changed: VS Code's data had it or not, and which browsers shipped it
  const gaps = (report) => new Map(Object.values(JSON.parse(report).gaps ?? {}).flat().map((g) => [g.name, g]));
  const BROWSER = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', safari: 'Safari' };
  const browsers = (list) => [].concat(list ?? []).map((b) => BROWSER[b] ?? b).join(', ');
  // Each change is { name, from, to, reason }: no from is added, no to is removed
  let was = {}, wasGaps = new Map();
  return versions.map(({ md, report, notes, ...v }) => {
    const now = items(md), nowGaps = gaps(report);
    const vscode = `VS Code ${JSON.parse(report).vscode?.version ?? ''}`.trim();
    const hover = Object.keys(now).find((s) => s.startsWith('Hover'));
    const reason = (section, name, from, to) => {
      const g = nowGaps.get(name), ships = browsers(g?.shipsIn), preview = browsers(g?.previewIn);
      if (from && to) return [...new Set(Object.keys(to).filter((c) => from[c] !== to[c]).map((c) => (c === 'Level' ? 'Level changed' : 'Browser support changed')))].join(', ');
      if (section === hover) return to ? `${vscode} has the property, without a description` : g ? `${vscode} dropped the property` : `${vscode} has a description`;
      if (to) return ships ? `${wasGaps.get(name)?.shipsIn.length === 0 ? 'Now ships' : 'Ships'} in ${ships}` : preview ? `Ships in preview builds of ${preview}` : was[hover]?.[name] ? `${vscode} dropped the property` : (g?.inSpec ?? !!g?.spec) ? 'In a spec' : 'Added by hand';
      if (now[hover]?.[name]) return `${vscode} has it, without a description`;
      if (!g) return `${vscode} has it`;
      // since implementedIn, items stay while in a spec or a browser; before it, they went once no browser shipped them
      return ships || preview ? 'Taken out by hand' : (g.inSpec ?? !!g.spec) || g.implementedIn ? 'No browser ships it any more' : 'No longer in a spec or any browser';
    };
    const sections = [...new Set([...Object.keys(now), ...Object.keys(was)])].map((section) => {
      const a = was[section] || {}, b = now[section] || {};
      const changes = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((n) => JSON.stringify(a[n]) !== JSON.stringify(b[n]))
        .map((name) => ({ name, from: a[name], to: b[name], reason: reason(section, name, a[name], b[name]) }));
      return { section, changes };
    }).filter((s) => s.changes.length);
    was = now;
    wasGaps = nowGaps;
    return { ...v, notes: notes.replace(/^Extension v?[\d.]+:\s*/, ''), sections };
  }).reverse();
}

// A badge in shields.io's flat style, drawn here rather than by shields.io: the README's images go through GitHub's
// image proxy, which on 2026-12-07 timed out on every shields.io badge on GitHub but reaches Pages.
const BADGE_COLORS = { brightgreen: '#4c1', yellow: '#dfb317', red: '#e05d44', lightgrey: '#9f9f9f' };
function badgeSvg(label, message, color) {
  const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  // TODO: arronei: about 6.5px a character at Verdana 11px; textLength fits the text to the box, so it never overflows
  const lw = Math.round(label.length * 6.5) + 10, mw = Math.round(message.length * 6.5) + 10, w = lw + mw;
  const text = (t, x, len) => `<text x="${x}" y="15" fill="#010101" fill-opacity=".3" textLength="${len}">${xml(t)}</text><text x="${x}" y="14" textLength="${len}">${xml(t)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${xml(label)}: ${xml(message)}"><title>${xml(label)}: ${xml(message)}</title>`
    + '<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>'
    + `<clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>`
    + `<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#555"/><rect x="${lw}" width="${mw}" height="20" fill="${BADGE_COLORS[color]}"/><rect width="${w}" height="20" fill="url(#s)"/></g>`
    + `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">${text(label, lw / 2, lw - 10)}${text(message, lw + mw / 2, mw - 10)}</g></svg>\n`;
}

// The README's status badges: how the published gap report compares with the latest data releases and upstream
// commits. Yellow means a rerun would pick up something new. A failed lookup gives a grey "unknown" badge instead
// of failing the deploy.
async function badges(dir) {
  fs.mkdirSync(dir);
  const report = readJSON(path.join(root, 'reports', 'latest.json'));
  const get = async (url, headers) => { const r = await fetch(url, { headers }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); };
  const badge = async (name, label, status) => {
    let message = 'unknown', color = 'lightgrey';
    try { [message, color] = await status(); } catch (e) { console.warn(yellow(`badge ${name}: ${e.message}`)); }
    fs.writeFileSync(path.join(dir, `${name}.svg`), badgeSvg(label, message, color));
  };
  const days = (Date.now() - new Date(report.generatedAt)) / 864e5;
  await badge('report', 'gap report', () => [report.generatedAt.slice(0, 10), days < 7 ? 'brightgreen' : days < 30 ? 'yellow' : 'red']);
  for (const [p, v] of Object.entries(report.sources)) {
    await badge(`npm-${p.replace(/^@/, '').replace('/', '-')}`, p, async () => {
      const latest = (await get(`https://registry.npmjs.org/${p}/latest`)).version;
      return v === latest ? [v, 'brightgreen'] : [`${v} → ${latest}`, 'yellow'];
    });
  }
  // the VS Code data the report compared against, against what VS Code stable installs now (tools/vscode-data.mjs)
  await badge('vscode', 'VS Code data', async () => {
    const { baseline } = await import('./vscode-data.mjs');
    const used = report.vscode ?? {};
    const same = ['vscode-css-languageservice', 'vscode-html-languageservice'].every((p) => used[p] === baseline[p]);
    return same ? [used.version, 'brightgreen'] : [`${used.version ?? 'unknown'} → ${baseline.version}`, 'yellow'];
  });
  const auth = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
  // not the language services: their main doesn't feed the report, the releases VS Code stable installs do (above)
  for (const s of SIBLINGS.filter((s) => !s.dir.endsWith('-languageservice'))) {
    await badge(`repo-${s.dir}`, s.upstream, async () => {
      const n = (await get(`https://api.github.com/repos/${s.upstream}/commits?since=${report.generatedAt}&per_page=100`, auth)).length;
      return n ? [`${n < 100 ? n : '100+'} new commits`, 'yellow'] : ['no new commits', 'brightgreen'];
    });
  }
}

const commands = { setup, update, all, warn, archive, site };
const cmd = commands[process.argv[2]];
if (!cmd) { console.error(`usage: node tools/cli.mjs ${Object.keys(commands).join(' | ')}`); process.exit(2); }
await cmd();
