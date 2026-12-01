// token-radar-01 entrypoint (Node 22, standard library only).
//
// Pipeline, in order:
//   1. locate the sealed snapshot (a file path, or a directory holding snapshot.json)
//   2. parse it and let lib/model.ts score every pre-token protocol into a ranked board
//   3. refuse to emit anything if the model's own gate check rejects that board
//   4. write board.json and the dashboard's data.js into the output directory
//   5. stage the static dashboard/ and screenshots/ trees next to them
//   6. write dossier.json LAST — the vendored builder summarises whatever already sits
//      in the output directory, and the scorer rebuilds and byte-compares it
//
// The dashboard is plain static files (index.html / app.css / app.js); it reads the
// data.js written in step 4, so page and board can never drift apart.
//
// Local run, with MAKEFUN_OUTPUT_DIR standing in for the grader's /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** Directory this file lives in; dashboard/ and screenshots/ are resolved against it. */
const entryDir = fileURLToPath(new URL('.', import.meta.url));

/** Caps handed to the dossier builder; the byte cap on dashboard text shapes the page. */
const DOSSIER_TEXT_LIMIT = 65_536;
const SHOT_LIMITS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_LIMITS = { max_files: 400, max_bytes: 4_194_304 };

/** Screenshot filenames: 1–128 chars of letters, digits, dot, underscore, hyphen. */
const SHOT_NAME_OK = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/**
 * Read one CLI flag. The spaced form (`--input path`) wins when present;
 * otherwise the equals form (`--input=path`); otherwise the fallback.
 */
function flagValue(name: string, fallback: string): string {
  const argv = process.argv;
  const at = argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1]!;
  const glued = argv.find((a) => a.startsWith(`--${name}=`));
  return glued === undefined ? fallback : glued.slice(name.length + 3);
}

/** Print a refusal to stderr and stop with the given exit code. */
function die(code: number, message: string): never {
  process.stderr.write(message);
  process.exit(code);
}

/**
 * Copy every regular file of one directory into another (created as needed),
 * skipping dotfiles. Returns the copied names, in directory order.
 */
function stageTree(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) return [];
  mkdirSync(toDir, { recursive: true });
  const staged: string[] = [];
  for (const name of readdirSync(fromDir)) {
    if (name.startsWith('.')) continue;
    const source = join(fromDir, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(toDir, name));
    staged.push(name);
  }
  return staged;
}

/**
 * The hand-in needs at least three screenshots — board, detail, filtered —
 * and every staged name must be plain enough for the dossier's file table.
 * Refuses (exit 1) on the first problem found.
 */
function requireUsableShots(shots: string[]): void {
  if (shots.length < 3) {
    die(1, `token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  }
  for (const name of shots) {
    if (!SHOT_NAME_OK.test(name)) {
      die(1, `token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    }
  }
}

function main(): void {
  // -- where the snapshot lives -------------------------------------------------
  const inputArg = flagValue('input', '/input');
  const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(snapshotPath)) {
    die(2, `token radar: no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  }
  const outDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  // -- score, and let the model veto its own board before anything is written --
  const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const veto = boardIssue(board, snapshot);
  if (veto !== null) {
    die(1, `token radar: the model wrote a board the gate refuses: ${veto}\n`);
  }

  // -- board + the dashboard's data ---------------------------------------------
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(outDir, 'data.js'), dataScript(radar));

  // -- static assets --------------------------------------------------------------
  stageTree(join(entryDir, 'dashboard'), join(outDir, 'dashboard'));
  const shots = stageTree(join(entryDir, 'screenshots'), join(outDir, 'screenshots'));
  requireUsableShots(shots);

  // -- dossier last, on purpose (see the header) ----------------------------------
  const dossier = buildDossier(outDir, {
    text_max_bytes: DOSSIER_TEXT_LIMIT,
    screenshots: SHOT_LIMITS,
    dashboard: DASHBOARD_LIMITS,
  });
  writeFileSync(join(outDir, 'dossier.json'), dossier);

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(outDir, 'board.json')}, ${join(outDir, 'data.js')}, ${join(outDir, 'dashboard')} (3 files), ${join(outDir, 'screenshots')} (${shots.length} images) and ${join(outDir, 'dossier.json')}\n`,
  );
}

main();
