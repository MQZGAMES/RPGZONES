// RPGZONES (dez/2026): uma criatura nova em cada uma das 20 zonas e um chefe de elite no anel 3 de cada braço.
// Sem skills, o poder vem dos equipamentos: cada criatura nova solta peças da faixa de nível dela (Normal, Rara ou
// Épica, ver rollLootQuality) e os chefes de elite soltam quase sempre uma peça, com chance maior de Rara/Épica.
// O resto do loot (troféu, poções) reaproveita o de uma espécie parecida da mesma faixa.
//
//   Norte  Cão Selvagem (5) · Lince da Taiga (12) · Javali das Neves (31) · Aranha de Gelo (52) · Serpe da Tempestade (90)
//          Wyrm da Nevasca — elite, Geleira (66)
//   Leste  Escorpião da Campina (3) · Javali da Savana (12) · Serpe da Areia (28) · Lobo de Brasa (82)
//          Rei Escorpião — elite, Dunas Rubras (66)
//   Sul    Aranha do Junco (5) · Slime Tóxico (9) · Javali da Selva (26) · Lobo Espectral (84)
//          Hidra do Pântano — elite, Pântano Corrompido (58)
//   Oeste  Sapo das Colinas (3) · Escorpião das Ruínas (12) · Javali de Ferro (31) · Serpe do Abismo (95)
//          Urso Presa-de-Sangue — elite, Charneca (58)
import type { ItemDef, LootEntry } from '../domain/entities/definitions';
import { ITEMS } from './items';
import { isEquipment } from './quality';
import type { Species } from './monsters';

type ZoneSpecies = Omit<Species, 'loot'> & { lootFrom: string };

/** Chance total de soltar uma peça de equipamento (dividida entre as peças da faixa). */
export const ZONE_GEAR_CHANCE = { normal: 0.04, elite: 0.6 } as const;

const quad = { directions: 2 as const, behavior: 'melee' as const };

const defs: ZoneSpecies[] = [
  // ---------------------------------------------------------------- norte
  { id: 'wild_dog', name: 'Cão Selvagem', description: 'Vira-lata feroz dos campos; anda em bando atrás de restos.', sprite: 'wild_dog', ...quad, tier: 0, step: 2, speed: 3.6, attack: { kind: 'melee', range: 1, intervalMs: 1700, element: 'physical' }, aggroRadius: 6, leash: 9, wanderRadius: 4, respawnMs: 18000, shadow: 'm', scale: 0.85, lootFrom: 'fox' },
  { id: 'lynx', name: 'Lince da Taiga', description: 'Felino silencioso dos pinheirais; ataca rápido e some na sombra.', sprite: 'lynx', ...quad, tier: 1, step: 2, speed: 3.8, attack: { kind: 'melee', range: 1, intervalMs: 1500, element: 'physical' }, resistances: { ice: 0.9, fire: 1.1 }, aggroRadius: 7, leash: 10, wanderRadius: 4, respawnMs: 24000, shadow: 'm', lootFrom: 'wolf' },
  { id: 'snow_boar', name: 'Javali das Neves', description: 'Couraça de gelo no lombo; investe de cabeça baixa pela tundra.', sprite: 'snow_boar', ...quad, tier: 4, step: 1, speed: 3.1, attack: { kind: 'melee', range: 1, intervalMs: 1900, element: 'physical' }, resistances: { ice: 0.6, fire: 1.2 }, aggroRadius: 6, leash: 10, wanderRadius: 3, respawnMs: 32000, shadow: 'l', lootFrom: 'polar_bear' },
  { id: 'frost_spider', name: 'Aranha de Gelo', description: 'Tece teias de cristal entre os blocos de gelo da geleira.', sprite: 'frost_spider', directions: 1, behavior: 'melee', tier: 7, step: 0, speed: 3.2, attack: { kind: 'melee', range: 1, intervalMs: 1700, element: 'ice' }, resistances: { ice: 0.4, fire: 1.3 }, aggroRadius: 7, leash: 10, wanderRadius: 3, respawnMs: 40000, shadow: 'm', lootFrom: 'glacier_wolf' },
  { id: 'storm_drake', name: 'Serpe da Tempestade', description: 'Plana entre os raios do pico e cospe energia congelante.', sprite: 'storm_drake', directions: 2, behavior: 'skirmisher', tier: 11, step: 2, speed: 3.0, attack: { kind: 'ranged', range: 4, intervalMs: 2200, element: 'energy', projectile: 'proj_energy' }, resistances: { energy: 0.4, ice: 0.7, earth: 1.2 }, aggroRadius: 8, leash: 11, wanderRadius: 3, respawnMs: 70000, shadow: 'l', scale: 0.95, lootFrom: 'frost_colossus' },
  { id: 'frost_wyrm', name: 'Wyrm da Nevasca', description: 'Chefe da geleira: dragão branco e antigo; quase sempre guarda um equipamento.', sprite: 'frost_wyrm', ...quad, tier: 8, step: 2, elite: 2, speed: 2.8, attack: { kind: 'ranged', range: 4, intervalMs: 2300, element: 'ice', projectile: 'proj_ice' }, resistances: { ice: 0.2, fire: 1.3, holy: 1.1 }, aggroRadius: 8, leash: 11, wanderRadius: 2, respawnMs: 240000, shadow: 'l', scale: 1.35, lootFrom: 'ice_dragon' },
  // ---------------------------------------------------------------- leste
  { id: 'meadow_scorpion', name: 'Escorpião da Campina', description: 'Pequeno e esverdeado; a picada arde mais do que machuca.', sprite: 'meadow_scorpion', directions: 1, behavior: 'melee', tier: 0, step: 1, speed: 3.0, attack: { kind: 'melee', range: 1, intervalMs: 1800, element: 'earth' }, resistances: { earth: 0.8 }, aggroRadius: 5, leash: 8, wanderRadius: 3, respawnMs: 16000, shadow: 's', scale: 0.7, lootFrom: 'lizard' },
  { id: 'warthog', name: 'Javali da Savana', description: 'Presas curvas e mau humor; corre atrás de quem chega perto.', sprite: 'warthog', ...quad, tier: 1, step: 2, speed: 3.4, attack: { kind: 'melee', range: 1, intervalMs: 1800, element: 'physical' }, resistances: { fire: 1.1 }, aggroRadius: 6, leash: 10, wanderRadius: 4, respawnMs: 24000, shadow: 'l', scale: 0.9, lootFrom: 'jackal' },
  { id: 'sand_wyvern', name: 'Serpe da Areia', description: 'Mergulha das dunas e cospe areia quente.', sprite: 'sand_wyvern', directions: 2, behavior: 'skirmisher', tier: 4, step: 0, speed: 3.0, attack: { kind: 'ranged', range: 4, intervalMs: 2200, element: 'fire', projectile: 'proj_fire' }, resistances: { fire: 0.6, ice: 1.2 }, aggroRadius: 7, leash: 11, wanderRadius: 3, respawnMs: 40000, shadow: 'l', scale: 0.85, lootFrom: 'desert_lizard' },
  { id: 'scorpion_king', name: 'Rei Escorpião', description: 'Chefe das dunas: carapaça dourada em brasa; quase sempre guarda um equipamento.', sprite: 'scorpion_king', directions: 1, behavior: 'melee', tier: 8, step: 2, elite: 2, speed: 2.8, attack: { kind: 'melee', range: 1, intervalMs: 1900, element: 'fire' }, resistances: { fire: 0.3, earth: 0.7, ice: 1.3 }, aggroRadius: 7, leash: 10, wanderRadius: 2, respawnMs: 240000, shadow: 'l', scale: 1.5, lootFrom: 'red_scorpion' },
  { id: 'ember_wolf', name: 'Lobo de Brasa', description: 'Nasceu da cinza do vulcão; o pelo solta faíscas a cada passo.', sprite: 'ember_wolf', ...quad, tier: 10, step: 2, speed: 3.7, attack: { kind: 'melee', range: 1, intervalMs: 1600, element: 'fire' }, resistances: { fire: 0.2, ice: 1.4 }, aggroRadius: 8, leash: 11, wanderRadius: 4, respawnMs: 60000, shadow: 'm', lootFrom: 'behemoth' },
  // ---------------------------------------------------------------- sul
  { id: 'reed_spider', name: 'Aranha do Junco', description: 'Esconde-se entre os juncos da margem e pica de surpresa.', sprite: 'reed_spider', directions: 1, behavior: 'melee', tier: 0, step: 2, speed: 3.2, attack: { kind: 'melee', range: 1, intervalMs: 1700, element: 'earth' }, resistances: { earth: 0.8, fire: 1.2 }, aggroRadius: 5, leash: 8, wanderRadius: 3, respawnMs: 16000, shadow: 's', scale: 0.8, lootFrom: 'toad' },
  { id: 'toxic_slime', name: 'Slime Tóxico', description: 'Lodo ácido do pântano; corrói o que encosta.', sprite: 'toxic_slime', directions: 1, behavior: 'melee', tier: 1, step: 1, speed: 2.4, attack: { kind: 'melee', range: 1, intervalMs: 2000, element: 'earth' }, resistances: { earth: 0.5, fire: 1.2 }, aggroRadius: 5, leash: 9, wanderRadius: 3, respawnMs: 20000, shadow: 'm', lootFrom: 'marsh_toad' },
  { id: 'jungle_boar', name: 'Javali da Selva', description: 'Coberto de musgo; derruba árvores pequenas na investida.', sprite: 'jungle_boar', ...quad, tier: 3, step: 2, speed: 3.3, attack: { kind: 'melee', range: 1, intervalMs: 1800, element: 'physical' }, resistances: { earth: 0.8, fire: 1.1 }, aggroRadius: 6, leash: 10, wanderRadius: 3, respawnMs: 30000, shadow: 'l', lootFrom: 'crocodile' },
  { id: 'bog_hydra', name: 'Hidra do Pântano', description: 'Chefe do pântano corrompido: cospe veneno; quase sempre guarda um equipamento.', sprite: 'bog_hydra', ...quad, tier: 7, step: 2, elite: 2, speed: 2.7, attack: { kind: 'ranged', range: 4, intervalMs: 2300, element: 'earth', projectile: 'proj_earth' }, resistances: { earth: 0.2, fire: 1.3, holy: 1.1 }, aggroRadius: 8, leash: 11, wanderRadius: 2, respawnMs: 240000, shadow: 'l', scale: 1.35, lootFrom: 'basilisk' },
  { id: 'spectral_wolf', name: 'Lobo Espectral', description: 'Alma penada de uma matilha antiga; atravessa as lápides da necrópole.', sprite: 'spectral_wolf', ...quad, tier: 11, step: 0, speed: 3.8, attack: { kind: 'melee', range: 1, intervalMs: 1600, element: 'energy' }, resistances: { energy: 0.3, physical: 0.9, holy: 1.4 }, aggroRadius: 8, leash: 11, wanderRadius: 4, respawnMs: 60000, shadow: 'm', lootFrom: 'reaper' },
  // ---------------------------------------------------------------- oeste
  { id: 'hill_toad', name: 'Sapo das Colinas', description: 'Sapo gordo das colinas; cospe água de longe.', sprite: 'hill_toad', directions: 1, behavior: 'skirmisher', tier: 0, step: 1, speed: 2.6, attack: { kind: 'ranged', range: 3, intervalMs: 2200, element: 'earth', projectile: 'proj_earth' }, resistances: { earth: 0.8 }, aggroRadius: 5, leash: 8, wanderRadius: 3, respawnMs: 16000, shadow: 's', lootFrom: 'slime' },
  { id: 'ruin_scorpion', name: 'Escorpião das Ruínas', description: 'Carapaça cor de pedra; vive entre as colunas caídas.', sprite: 'ruin_scorpion', directions: 1, behavior: 'melee', tier: 1, step: 2, speed: 3.0, attack: { kind: 'melee', range: 1, intervalMs: 1800, element: 'physical' }, resistances: { earth: 0.8, physical: 0.9 }, aggroRadius: 6, leash: 9, wanderRadius: 3, respawnMs: 24000, shadow: 'm', scale: 0.85, lootFrom: 'skeleton' },
  { id: 'iron_boar', name: 'Javali de Ferro', description: 'Placas de minério cresceram no couro; difícil de ferir.', sprite: 'iron_boar', ...quad, tier: 4, step: 1, speed: 3.0, attack: { kind: 'melee', range: 1, intervalMs: 1900, element: 'physical' }, resistances: { physical: 0.85, energy: 1.3 }, aggroRadius: 6, leash: 10, wanderRadius: 3, respawnMs: 32000, shadow: 'l', lootFrom: 'cave_bear' },
  { id: 'blood_bear', name: 'Urso Presa-de-Sangue', description: 'Chefe da charneca: cheio de cicatrizes; quase sempre guarda um equipamento.', sprite: 'blood_bear', ...quad, tier: 7, step: 2, elite: 2, speed: 3.0, attack: { kind: 'melee', range: 1, intervalMs: 2000, element: 'physical' }, resistances: { physical: 0.9, ice: 0.8, fire: 1.1 }, aggroRadius: 7, leash: 10, wanderRadius: 2, respawnMs: 240000, shadow: 'l', scale: 1.4, lootFrom: 'elder_bear' },
  { id: 'abyss_wyvern', name: 'Serpe do Abismo', description: 'Voa sobre o abismo primordial e cospe energia do vazio.', sprite: 'abyss_wyvern', directions: 2, behavior: 'skirmisher', tier: 12, step: 1, speed: 3.0, attack: { kind: 'ranged', range: 4, intervalMs: 2200, element: 'energy', projectile: 'proj_energy' }, resistances: { energy: 0.3, holy: 1.3 }, aggroRadius: 8, leash: 11, wanderRadius: 3, respawnMs: 70000, shadow: 'l', scale: 1.0, lootFrom: 'void_horror' },
];

/** Peças normais (sem variante) cujo nível mínimo cai na faixa da criatura. */
export function gearForLevel(level: number, items: Readonly<Record<string, ItemDef>> = ITEMS): ItemDef[] {
  const pool = Object.values(items).filter((i) => isEquipment(i) && !i.baseId);
  for (const span of [8, 14, 24]) {
    const hit = pool.filter((i) => (i.minLevel ?? 0) <= level && (i.minLevel ?? 0) > level - span);
    if (hit.length) return hit;
  }
  return [];
}

function gearLoot(level: number, elite: boolean): LootEntry[] {
  const gear = gearForLevel(level);
  const each = (elite ? ZONE_GEAR_CHANCE.elite : ZONE_GEAR_CHANCE.normal) / Math.max(1, gear.length);
  return gear.map((i) => ({ itemId: i.id, chance: Math.round(each * 1e5) / 1e5, min: 1, max: 1 }));
}

export const ZONE_SPECIES_IDS: readonly string[] = defs.map((d) => d.id);

/** `ref` = espécies já existentes (para o loot de referência); `levelOf` = nível da espécie pela escada de força. */
export function zoneSpecies(ref: readonly Species[], levelOf: (s: Pick<Species, 'tier' | 'step'>) => number): Species[] {
  const lootOf = (id: string): readonly LootEntry[] => {
    const s = ref.find((x) => x.id === id);
    if (!s) throw new Error(`Espécie de referência inexistente: ${id}`);
    return s.loot;
  };
  return defs.map(({ lootFrom, ...rest }) => ({
    ...rest,
    loot: [...lootOf(lootFrom).filter((e) => !isEquipment(ITEMS[e.itemId] ?? ({} as ItemDef))), ...gearLoot(levelOf(rest), !!rest.elite)],
  }));
}
