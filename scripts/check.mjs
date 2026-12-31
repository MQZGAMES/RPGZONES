// Confere tudo antes de publicar: tipos, lint e os testes (em 4 partes ao mesmo tempo). Para na primeira falha.
import { spawn } from 'node:child_process';

const run = (name, args) =>
  new Promise((done) => {
    const t0 = Date.now();
    let out = '';
    const p = spawn(['npx', ...args].join(' '), { shell: true });
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => {
      console.log(`${code ? 'FALHOU' : 'ok'}  ${name} (${Math.round((Date.now() - t0) / 1000)} s)`);
      if (code) console.log(out);
      done(!code);
    });
  });

const all = async (jobs) => {
  if ((await Promise.all(jobs)).includes(false)) process.exit(1);
};
await all([run('tipos', ['tsc', '--noEmit']), run('tipos dos scripts', ['tsc', '--noEmit', '-p', 'scripts']), run('lint', ['eslint', '.'])]);
await all([1, 2, 3, 4].map((i) => run(`testes ${i}/4`, ['vitest', 'run', `--shard=${i}/4`])));
