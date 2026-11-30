// Token Radar entrypoint (Node 22+, standard library only).
// Reads the sealed snapshot, scores pre-token protocols via live peer multiples (lib/model.ts),
// validates gate invariants, copies dashboard/ and screenshots/, and builds canonical dossier.json.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_VERSION, boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

function copyFiles(from: string, to: string): { names: string[]; totalBytes: number } {
  if (!existsSync(from)) return { names: [], totalBytes: 0 };
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  let totalBytes = 0;
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    const st = statSync(path);
    if (!st.isFile()) continue;
    copyFileSync(path, join(to, name));
    names.push(name);
    totalBytes += st.size;
  }
  return { names, totalBytes };
}

const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
if (dash.totalBytes > TEXT_MAX_BYTES) {
  process.stderr.write(`token radar: dashboard/ is ${dash.totalBytes} bytes, exceeding ${TEXT_MAX_BYTES} bytes dossier source cap\n`);
  process.exit(1);
}
for (const name of dash.names) {
  if (/\.(html|css|js|mjs)$/i.test(name)) {
    const body = readFileSync(join(out, 'dashboard', name), 'utf8');
    if (/https?:\/\//i.test(body)) {
      process.stderr.write(`token radar: dashboard/${name} contains a network URL, violating offline rendering rules\n`);
      process.exit(1);
    }
  }
}

const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.names.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.names.length} image${shots.names.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots.names) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

const dossier = buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: DASHBOARD_CAPS,
});
writeFileSync(join(out, 'dossier.json'), dossier);

const conf = radar.confidence_counts;
const top3 = board.slice(0, 3).map((r) => `#${r.rank} ${r.slug}=$${Math.round(r.implied_value_usd / 1e6)}M`).join(', ');
process.stdout.write(
  `token radar (${MODEL_VERSION}): ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ` +
    `${board.length} scored (${radar.early_size} early, ${radar.live_comp_count} live peers, median ${radar.global_median_multiple}x)\n` +
    `token radar top3: ${top3}\n` +
    `token radar confidence: High=${conf.High}, Medium=${conf.Medium}, Low=${conf.Low}\n` +
    `token radar artifacts: dashboard=${dash.names.length} files (${dash.totalBytes} B), ` +
    `screenshots=${shots.names.length} (${shots.totalBytes} B), dossier=${dossier.length} B\n`,
);
