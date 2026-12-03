#!/usr/bin/env node
/**
 * Builds the static puzzle set from the Lichess puzzle database (CC0, database.lichess.org).
 *   node scripts/import-puzzles.mjs path/to/lichess_db_puzzle.csv.zst
 * Writes public/data/puzzles/band-<rating>.json (100-point bands, popular puzzles only) and an
 * index with a year of daily puzzles. Puzzle IDs are effectively random, so reading the head of
 * the file is a fair sample; the stream stops once every band is full.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';

const src = process.argv[2];
if (!src) {
  console.error('usage: node scripts/import-puzzles.mjs <lichess_db_puzzle.csv.zst>');
  process.exit(1);
}
const outDir = path.resolve('public/data/puzzles');
const PER_BAND = 800;
const MIN = 400;
const MAX = 2900;
const DAILY = 366;

const bands = new Map();
for (let r = MIN; r < MAX; r += 100) bands.set(r, []);
const daily = [];
let rows = 0;

// Lichess archives open with a zstd skippable frame (seekable format) that Node's decoder rejects:
// skip it by reading its length from the header.
const head = Buffer.alloc(8);
const fd = fs.openSync(src, 'r');
fs.readSync(fd, head, 0, 8, 0);
fs.closeSync(fd);
const magic = head.readUInt32LE(0);
const start = (magic & 0xfffffff0) === 0x184d2a50 ? 8 + head.readUInt32LE(4) : 0;
const input = fs.createReadStream(src, { start }).pipe(zlib.createZstdDecompress());
input.on('error', (e) => {
  // A partially downloaded archive ends mid-frame; everything read so far is still usable.
  console.warn(`stream ended early: ${e.message}`);
});
const rl = readline.createInterface({ input, crlfDelay: Infinity });

function full() {
  for (const list of bands.values()) if (list.length < PER_BAND) return false;
  return daily.length >= DAILY;
}

for await (const line of rl) {
  if (rows++ === 0 && line.startsWith('PuzzleId')) continue;
  const [id, fen, moves, ratingS, , popS, playsS, themes] = line.split(',');
  const rating = Number(ratingS);
  const pop = Number(popS);
  const plays = Number(playsS);
  if (!id || !fen || !moves || !Number.isFinite(rating)) continue;
  if (pop < 85 || plays < 300) continue;
  const tuple = [id, fen, moves, rating, themes];
  const band = Math.floor(rating / 100) * 100;
  const list = bands.get(band);
  if (list && list.length < PER_BAND) list.push(tuple);
  if (daily.length < DAILY && rating >= 1300 && rating <= 2100 && pop >= 95 && plays >= 3000 && moves.split(' ').length >= 4) daily.push(tuple);
  if (full()) break;
}
rl.close();

fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (f.startsWith('band-')) fs.unlinkSync(path.join(outDir, f));
const index = { bands: [], daily, total: 0 };
for (const [min, list] of bands) {
  if (!list.length) continue;
  const file = `band-${min}.json`;
  fs.writeFileSync(path.join(outDir, file), JSON.stringify(list));
  index.bands.push({ min, max: min + 99, file, count: list.length });
  index.total += list.length;
}
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index));
console.log(`read ${rows} rows · wrote ${index.total} puzzles in ${index.bands.length} bands · ${daily.length} daily`);
