// Local re-implementation of token-radar-01's seven gate rows, from RULES.txt.
// Usage: node check-gate.mjs <out dir> <snapshot.json>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';

const out = process.argv[2] ?? 'out1';
const snapPath = process.argv[3];
const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
const watchlist = new Set(snap.watchlist);
const slugs = new Set(snap.protocols.map((p) => p.slug));
let failures = 0;
const row = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

// 1. dashboard_files
{
  const files = [];
  const walk = (d, rel = '') => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(d, e.name), p);
      else files.push(p);
    }
  };
  walk(join(out, 'dashboard'));
  const hasHtml = files.some((f) => f.endsWith('index.html'));
  const hasCss = files.some((f) => f.endsWith('.css'));
  const hasJs = files.some((f) => f.endsWith('.js'));
  const totalBytes = files.reduce((n, f) => n + statSync(join(out, 'dashboard', f)).size, 0);
  const nameOk = files.every((f) => /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,127}$/.test(f) && !/(^|\/)\./.test(f));
  let netOk = true;
  let offender = '';
  for (const f of files) {
    const text = readFileSync(join(out, 'dashboard', f), 'utf8');
    if (/(?:href|src)\s*=\s*["']https?:|@import\s+["']https?:|from\s+["']https?:|require\(\s*["']https?:|import\(\s*["']https?:/.test(text)) {
      netOk = false;
      offender = f;
      break;
    }
    if (f.endsWith('.css') && /https?:\/\//.test(text)) { netOk = false; offender = f; break; }
  }
  row('dashboard_files', hasHtml && hasCss && hasJs && files.length <= 400 && totalBytes <= 4_194_304 && nameOk && netOk,
    `${files.length} files, ${totalBytes} bytes, html=${hasHtml} css=${hasCss} js=${hasJs} names=${nameOk} no-network=${netOk}${offender ? ` (${offender})` : ''}`);
}

// 2. board_file
let board;
{
  const raw = readFileSync(join(out, 'board.json'), 'utf8');
  const parsed = JSON.parse(raw);
  board = Array.isArray(parsed) ? parsed : parsed.rows;
  const sizeOk = Buffer.byteLength(raw) <= 8_388_608;
  const countOk = board.length >= 100 && board.length <= 4000;
  const bad = board.filter(
    (r) => !slugs.has(r.slug) || typeof r.name !== 'string' || !r.name || !Number.isSafeInteger(r.rank) || r.rank <= 0
      || !Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000
      || !Array.isArray(r.farm_steps),
  );
  const dupes = board.length - new Set(board.map((r) => r.slug)).size;
  const allSame = board.length >= 2 && board.every((r) => r.implied_value_usd === board[0].implied_value_usd);
  row('board_file', sizeOk && countOk && bad.length === 0 && dupes === 0 && !allSame,
    `${board.length} rows, ${raw.length} bytes, bad=${bad.length}, dupes=${dupes}, all-same=${allSame}`);
}

// 3. sorted_by_value
{
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  const ranksOk = ranks.every((v, i) => v === i + 1);
  const sorted = board.every((r, i) => i === 0 || r.implied_value_usd <= board[i - 1].implied_value_usd);
  row('sorted_by_value', ranksOk && sorted, `ranks 1..${board.length} exact=${ranksOk}, non-increasing=${sorted}`);
}

// 4. coverage
{
  const have = new Set(board.map((r) => r.slug));
  const missing = [...watchlist].filter((s) => !have.has(s));
  row('coverage', missing.length === 0, `${watchlist.size} watchlist slugs, missing=${missing.length}`);
}

// 5. farm_steps
{
  const bad = [];
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) bad.push(`${r.slug}: ${r.farm_steps.length} steps`);
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) bad.push(`${r.slug}: step ${t.length} chars`);
    }
  }
  row('farm_steps', bad.length === 0, bad.slice(0, 3).join('; ') || 'all rows 3–12 steps of 20–600 chars');
}

// 6. screenshots
{
  const shots = readdirSync(join(out, 'screenshots')).filter((n) => !n.startsWith('.')).sort();
  const { default: sharp } = { default: null };
  let ok = shots.length >= 3 && shots.length <= 4;
  let detail = `${shots.length} images`;
  const { PNG } = await import('node:zlib').catch(() => ({}));
  for (const name of shots) {
    const buf = readFileSync(join(out, 'screenshots', name));
    const isPng = buf[0] === 0x89 && buf[1] === 0x50;
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
    let w = 0;
    let h = 0;
    if (isPng) { w = buf.readUInt32BE(16); h = buf.readUInt32BE(20); }
    if (buf.length > 524_288) ok = false;
    if (!isPng && !isJpeg) ok = false;
    if (isPng && (Math.max(w, h) > 1440 || Math.min(w, h) < 800)) ok = false;
    detail += ` ${name} ${buf.length}B ${w}x${h}`;
  }
  row('screenshots', ok, detail);
}

// 7. dossier_matches
{
  const stored = readFileSync(join(out, 'dossier.json'));
  const rebuilt = buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } });
  const equal = Buffer.compare(stored, Buffer.from(rebuilt)) === 0;
  row('dossier_matches', equal && stored.length <= 1_572_864, `${stored.length} bytes, byte-identical=${equal}`);
}

console.log(failures === 0 ? 'GATE: ALL 7 ROWS PASS' : `GATE: ${failures} ROW(S) FAIL`);
process.exit(failures === 0 ? 0 : 1);
