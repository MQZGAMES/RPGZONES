// Characters used by the balance tools: a level, a vocation and the best Normal gear that level can buy.
import { GAME_DATA } from '../../../src/data';
import type { CharacterState } from '../../../src/domain/entities/character';
import type { EquipSlot, ItemDef } from '../../../src/domain/entities/definitions';
import { createCharacter } from '../../../src/domain/rules/character';
import { computeStats, type DerivedStats } from '../../../src/domain/rules/stats';
import type { VocationId } from '../../../src/domain/value-objects/ids';

const D = GAME_DATA;

/** Escolhe por slot o item de maior "pontuação" que a vocação pode usar neste nível. */
function bestGear(voc: VocationId, L: number): Partial<Record<EquipSlot, string>> {
  // só peças Normais: é o que qualquer um compra na loja
  const allowed = Object.values(D.items).filter((i) => i.slot && (i.quality ?? 'normal') === 'normal' && (!i.vocations || i.vocations.includes(voc)) && (i.minLevel ?? 1) <= L);
  const pick = (slot: EquipSlot, score: (i: ItemDef) => number, filter: (i: ItemDef) => boolean = () => true) =>
    allowed.filter((i) => i.slot === slot && filter(i)).sort((a, b) => score(b) - score(a))[0]?.id;
  const mage = voc === 'sorcerer' || voc === 'druid';
  const def = (i: ItemDef) => {
    const x = i.bonuses ?? {};
    const main = (mage ? (x.power ?? 0) : (x.attack ?? 0)) * 20 + (x.crit ?? 0) * 15;
    return (i.armor ?? 0) * 10 + (i.defense ?? 0) * 10 + (x.block ?? 0) * 8 + main + (x.maxHealth ?? 0) + (x.maxMana ?? 0) * (mage ? 3 : 0.2) + (x.speed ?? 0) * 10;
  };
  const g: Partial<Record<EquipSlot, string>> = {};
  if (voc === 'knight') g.mainHand = pick('mainHand', (i) => i.weapon!.attack, (i) => i.weapon?.kind === 'melee' && !i.twoHanded);
  if (voc === 'paladin') g.mainHand = pick('mainHand', (i) => i.weapon!.attack, (i) => i.weapon?.kind === 'distance' && !!i.twoHanded);
  if (voc === 'sorcerer' || voc === 'druid') g.mainHand = pick('mainHand', (i) => (i.weapon!.damage?.[0] ?? 0) + (i.weapon!.damage?.[1] ?? 0), (i) => i.weapon?.kind === 'wand');
  const twoHanded = !!(g.mainHand && D.items[g.mainHand]!.twoHanded);
  for (const slot of ['head', 'amulet', 'body', 'legs', 'ring', 'feet'] as EquipSlot[]) g[slot] = pick(slot, def);
  if (!twoHanded) g.offHand = pick('offHand', def);
  return g;
}

export function profile(voc: VocationId, L: number): { c: CharacterState; s: DerivedStats; gear: Partial<Record<EquipSlot, string>> } {
  const c = createCharacter(D, { id: 'x', name: 'Teste', vocation: voc, now: 0, position: { x: 0, y: 0 } });
  c.level = L;
  const gear = bestGear(voc, L);
  c.equipment = {};
  for (const [slot, id] of Object.entries(gear)) if (id) c.equipment[slot as EquipSlot] = { itemId: id, count: 1 };
  if (voc === 'paladin') c.inventory[0] = { itemId: 'arrow', count: 100 };
  return { c, s: computeStats(D, c), gear };
}

/** Dano médio da varinha/cajado equipado (0 para as outras armas): multiplica as magias de ataque dos magos. */
export function wandPowerOf(s: DerivedStats): number {
  return s.weapon.kind === 'wand' ? ((s.weapon.damage?.[0] ?? 0) + (s.weapon.damage?.[1] ?? 0)) / 2 : 0;
}
