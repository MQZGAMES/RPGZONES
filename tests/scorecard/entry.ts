// Tool: cost of each frame in the first seconds after entering the world (the hitch the player feels).
//   npx esbuild tests/scorecard/entry.ts --bundle --platform=node --format=esm --outfile=.scorecards/entry.mjs && node .scorecards/entry.mjs
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { makeSim } from '../helpers';

const SECONDS = 6;
const runs: number[][] = [];
for (let r = 0; r < 4; r++) {
  const sim = makeSim('druid', { seed: 7 + r });
  for (const def of Object.values(GAME_DATA.heroes)) {
    const c = createCharacter(GAME_DATA, { id: def.slotId, name: def.name, vocation: def.vocation, now: 0, position: sim.world.map.playerStart });
    c.level = 45;
    sim.addHero(def, c);
  }
  const frames: number[] = [];
  for (let k = 0; k < SECONDS * 60; k++) {
    const t = performance.now();
    sim.update(1000 / 60);
    frames.push(performance.now() - t);
  }
  runs.push(frames);
}
// the first run warms the JIT up, but it is also what the player gets: show both
const line = (f: number[]) => {
  const top = [...f].sort((a, b) => b - a);
  return `max ${top[0]!.toFixed(1)} ms | top5 ${top.slice(0, 5).map((x) => x.toFixed(0)).join(' ')} | >16ms ${f.filter((x) => x > 16).length} | total ${f.reduce((a, b) => a + b, 0).toFixed(0)} ms | worst frame #${f.indexOf(top[0]!)}`;
};
console.log(`cold  ${line(runs[0]!)}`);
runs.slice(1).forEach((f, i) => console.log(`warm${i + 1} ${line(f)}`));
