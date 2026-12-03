// Builds public/data/openings.json from the CC0 lichess-org/chess-openings TSV files.
// Usage: node scripts/build-openings.mjs <dir-with-a..e.tsv>
// Output maps a position key (piece placement + side + castling + ep) to [eco, name, plyCount].
import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/build-openings.mjs <tsv-dir>');
  process.exit(1);
}
const out = {};
let rows = 0;
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const lines = fs.readFileSync(path.join(dir, `${f}.tsv`), 'utf8').split('\n').slice(1);
  for (const line of lines) {
    if (!line.trim()) continue;
    const [eco, name, pgn] = line.split('\t');
    const chess = new Chess();
    try {
      chess.loadPgn(pgn);
    } catch {
      continue;
    }
    const key = chess.fen().split(' ').slice(0, 4).join(' ');
    const ply = chess.history().length;
    // Keep the deepest (most specific) name for each position.
    if (!out[key] || out[key][2] < ply) out[key] = [eco, name, ply];
    rows++;
  }
}
fs.writeFileSync('public/data/openings.json', JSON.stringify(out));
console.log(`openings: ${rows} rows -> ${Object.keys(out).length} positions`);
