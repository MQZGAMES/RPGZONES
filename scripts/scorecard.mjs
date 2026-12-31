// Scorecard of the hero AI: bundles tests/scorecard/run.ts and runs one process per level × seed, a few at a time.
//   node scripts/scorecard.mjs --levels 1,20,45,80 --seeds 11,23 --minutes 30 --save baseline [--compare other] [--jobs 6] [--heroes 24] [--solo 2 [--only knight,paladin]]
// The summary is printed and, with --save, written to .scorecards/<name>.json (ignored by git).
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1];
};
const levels = arg('levels', '1,20,45,80').split(',').map(Number);
const seeds = arg('seeds', '11').split(',').map(Number);
const minutes = Number(arg('minutes', 20));
const jobs = Number(arg('jobs', Math.max(1, Math.min(6, Math.floor(cpus().length / 2)))));
const dir = '.scorecards';
mkdirSync(dir, { recursive: true });
const id = `${process.pid}`;
const bundle = `${dir}/run-${id}.mjs`;
await build({ entryPoints: ['tests/scorecard/run.ts'], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'error', loader: { '.png': 'file' } });

const work = levels.flatMap((level) => seeds.map((seed) => ({ level, seed })));
const results = [];
const run = ({ level, seed }) =>
  new Promise((done, fail) => {
    const out = `${dir}/part-${id}-${level}-${seed}.json`;
    const p = spawn(process.execPath, [...(arg('prof') ? ['--cpu-prof', `--cpu-prof-dir=${dir}/prof`] : []), bundle], {
      env: { ...process.env, SC_LEVEL: String(level), SC_SEED: String(seed), SC_MINUTES: String(minutes), SC_HEROES: arg('heroes', ''), SC_SOLO: arg('solo', ''), SC_ONLY: arg('only', ''), SC_GOLD: arg('gold', ''), SC_WARM: arg('warm', ''), SC_OUT: out },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    p.on('exit', (code) => {
      if (code) return fail(new Error(`level ${level} seed ${seed}: exit ${code}`));
      results.push(JSON.parse(readFileSync(out, 'utf8')));
      done();
    });
  });
const queue = [...work];
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => { while (queue.length) await run(queue.shift()); }));

const KEYS = ['xph', 'deathsH', 'townPct', 'trips', 'stay', 'lives', 'manas', 'dryPct', 'potionGoldH', 'goldH', 'gearPct', ...(arg('solo') ? ['killsH', 'healPotsH', 'manaPotsH', 'dealtMin', 'manaPct'] : [])];
function summarize(rs, by) {
  const groups = {};
  for (const r of rs)
    for (const row of r.rows) (groups[by(row)] ??= []).push({ ...row, deathsH: row.deaths / (r.minutes / 60), trips: row.trips / (r.minutes / 60) });
  return Object.fromEntries(
    Object.entries(groups).map(([k, rows]) => [k, Object.fromEntries(KEYS.map((m) => [m, Math.round((rows.reduce((s, x) => s + (x[m] ?? 0), 0) / rows.length) * 100) / 100]))]),
  );
}
const summary = {
  print: results.sort((a, b) => a.level - b.level || a.seed - b.seed).map((r) => r.print).join(','),
  cpuPerSimMin: Math.round(results.reduce((s, r) => s + r.cpuPerSimMin, 0) / results.length),
  byLevel: summarize(results, (r) => `L${r.level}`),
  byVocation: summarize(results, (r) => `L${r.level} ${r.vocation}`),
  why: results.flatMap((r) => r.rows).reduce((o, r) => { for (const [k, v] of Object.entries(r.why)) o[k] = (o[k] ?? 0) + v; return o; }, {}),
  modes: results.flatMap((r) => r.rows).reduce((o, r, _, all) => { for (const [k, v] of Object.entries(r.modes)) o[k] = Math.round(((o[k] ?? 0) + v / all.length) * 10) / 10; return o; }, {}),
  // share of the time alone, in a pair, in a trio and in a group of four
  party: [0, 1, 2, 3].map((k) => { const rows = results.flatMap((r) => r.rows); return Math.round((rows.reduce((s, r) => s + (r.party?.[k] ?? 0), 0) / rows.length) * 10) / 10; }),
};
const save = arg('save');
if (save) writeFileSync(`${dir}/${save}.json`, JSON.stringify({ levels, seeds, minutes, summary, results }));
const other = arg('compare') && JSON.parse(readFileSync(`${dir}/${arg('compare')}.json`, 'utf8')).summary;
const table = (rows, base) => {
  console.log(['group'.padEnd(14), ...KEYS.map((k) => k.padStart(base ? 17 : 11))].join(''));
  for (const [k, r] of Object.entries(rows).sort((a, b) => parseInt(a[0].slice(1)) - parseInt(b[0].slice(1)) || a[0].localeCompare(b[0])))
    console.log([k.padEnd(14), ...KEYS.map((m) => (base?.[k] ? `${base[k][m]}>${r[m]}`.padStart(17) : String(r[m]).padStart(11)))].join(''));
};
table(summary.byLevel, other?.byLevel);
table(summary.byVocation, other?.byVocation);
console.log('town reasons', JSON.stringify(summary.why), '\nmodes %', JSON.stringify(summary.modes), other ? `\n(before ${JSON.stringify(other.modes)})` : '');
console.log(`alone/2/3/4 % ${JSON.stringify(summary.party)}${other?.party ? ` (before ${JSON.stringify(other.party)})` : ''}`);
console.log(`cpu ${summary.cpuPerSimMin} ms per simulated minute${other ? ` (before ${other.cpuPerSimMin})` : ''}\nprint ${summary.print}`);
