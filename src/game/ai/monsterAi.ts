// Creature AI. The code lives in ./monster (map in docs/AI.md):
//   brain (step and sleep), senses (target), states (what each state does), moves (walking), lifecycle (birth and return).
export { updateMonster, updateMonsters } from './monster/brain';
export { createMonster, findSpawnCell, sendHome } from './monster/lifecycle';
