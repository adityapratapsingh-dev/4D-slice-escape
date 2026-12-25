/**
 * Toolchain gate: every shipped room must be provably completable.
 * Run with `npm run verify:levels`.
 */
import {
  CAMPAIGN_INDEX,
  getCampaignLevel,
  getDailyLevel,
  getPracticeLevel,
  solveLevel,
} from '../src/engine/levelGenerator';
import { utcDateKey } from '../src/engine/seededRng';
import type { LevelData } from '../src/engine/types';

let failures = 0;
let checks = 0;

function report(level: LevelData): void {
  checks += 1;
  const solved = solveLevel(level);
  const shards = level.blocks.filter((b) => b.kind === 'shard').length;
  const ok = solved.solvable && solved.shards === shards && level.par >= 0;
  if (!ok) failures += 1;
  const status = ok ? 'PASS' : 'FAIL';
  console.log(
    `${status}  ${level.id.padEnd(12)} ${level.label.padEnd(12)} par=${String(level.par).padStart(2)} ` +
      `actions=${String(solved.actions).padStart(3)} shards=${solved.shards}/${shards} ` +
      `cells=${level.blocks.filter((b) => b.kind === 'platform').length} ` +
      `size=${level.cols}x${level.rows} time=${(level.parTimeMs / 1000).toFixed(1)}s`,
  );
}

console.log('campaign');
for (const entry of CAMPAIGN_INDEX) report(getCampaignLevel(entry.index));

console.log('\ndaily');
const today = utcDateKey();
const base = new Date(`${today}T00:00:00Z`).getTime();
for (let i = 0; i < 12; i += 1) {
  const key = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
  report(getDailyLevel(key));
}

console.log('\npractice');
for (let seed = 1; seed <= 8; seed += 1) report(getPracticeLevel(seed * 7919));

console.log(`\n${checks - failures}/${checks} rooms verified solvable`);
if (failures > 0) {
  throw new Error(`${failures} room(s) failed reachability validation`);
}
