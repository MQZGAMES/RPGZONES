// Estilo de jogo da sessão: cada vez que um herói entra no jogo ele "decide" como vai jogar hoje, como gente de
// verdade. Uns querem subir de nível rápido (gastam mais poção e arriscam caças que rendem mais XP), outros caçam
// atrás de loot e equipamento, outros fazem comércio no mercado, outros querem grupo, e uma minoria sai para matar
// gente (PK). O temperamento pesa no sorteio, mas não decide sozinho: o mesmo herói varia de um dia para o outro.
// Com o estilo vem a companhia: a maioria prefere caçar sozinha, uns em dupla, menos em trio e raramente em quatro. A
// vontade muda no meio do jogo (a cada 30 a 90 min) e a cada novo login.
// Ninguém fica parado na vila: todo estilo caça; o que muda é o que ele valoriza.
// Aqui também fica a memória de quem matou cada herói (dura entre as sessões, enquanto o mundo está aberto).
import type { Temperament } from '../../domain/entities/definitions';

export type SessionStyle = 'leveler' | 'looter' | 'merchant' | 'social' | 'pker' | 'balanced';

/** Tamanho de grupo que ele quer hoje, contando com ele (1 = sozinho). */
export type Company = 1 | 2 | 3 | 4;

export interface SessionPlan {
  style: SessionStyle;
  startedAt: number;
  company: Company;
  /** Quando muda de ideia (sorteia estilo e companhia de novo). */
  until: number;
}

export const SESSION_LABEL: Record<SessionStyle, string> = {
  leveler: 'focado em upar',
  looter: 'caçando loot',
  merchant: 'fazendo comércio',
  social: 'procurando grupo',
  pker: 'caçando jogadores',
  balanced: 'de boa',
};

export const COMPANY_LABEL: Record<Company, string> = {
  1: 'prefere caçar sozinho',
  2: 'prefere caçar em dupla',
  3: 'prefere caçar em trio',
  4: 'prefere caçar em grupo de 4',
};

/** Peso de cada estilo para este temperamento (o PK é sempre minoria e só para quem tem coragem ou ganância). */
export function sessionWeights(t: Temperament): Record<SessionStyle, number> {
  const pkProne = t.bravery >= 0.55 || t.greed >= 0.65;
  return {
    leveler: 0.25 + t.discipline * 0.3,
    looter: 0.15 + t.greed * 0.35,
    merchant: 0.05 + t.greed * 0.12 + t.discipline * 0.05,
    social: 0.08 + t.sociability * 0.3,
    pker: pkProne ? 0.03 + t.greed * 0.04 + t.bravery * 0.03 : 0,
    balanced: 0.22,
  };
}

function weighted<T>(options: readonly (readonly [T, number])[], roll: number, fallback: T): T {
  let left = roll * options.reduce((s, [, v]) => s + v, 0);
  for (const [value, v] of options) {
    left -= v;
    if (left < 0) return value;
  }
  return fallback;
}

/**
 * Peso de cada tamanho de grupo. Sozinho é o normal; quem é sociável aceita mais companhia e quem entrou "procurando
 * grupo" nunca quer ficar só. São vontades, não o resultado: quem quer dupla e não acha parceiro caça sozinho.
 */
export function companyWeights(t: Temperament, style: SessionStyle): Record<Company, number> {
  if (style === 'social') return { 1: 0, 2: 0.5, 3: 0.27, 4: 0.23 };
  const s = t.sociability * (style === 'pker' ? 0.5 : 1);
  return { 1: 0.9 - s * 0.2, 2: 0.06 + s * 0.12, 3: 0.025 + s * 0.04, 4: 0.015 + s * 0.04 };
}

export function rollCompany(t: Temperament, style: SessionStyle, roll: number): Company {
  const w = companyWeights(t, style);
  return weighted<Company>([[1, w[1]], [2, w[2]], [3, w[3]], [4, w[4]]], roll, 1);
}

/** Sorteia o estilo de hoje, a companhia e até quando valem (cada sorteio em [0, 1)). */
export function rollSession(t: Temperament, roll: number, now: number, companyRoll = 0, timeRoll = 0.5): SessionPlan {
  const style = weighted(Object.entries(sessionWeights(t)) as [SessionStyle, number][], roll, 'balanced');
  return { style, startedAt: now, company: rollCompany(t, style, companyRoll), until: now + (30 + timeRoll * 60) * 60000 };
}

/** Efeitos práticos do estilo na IA. */
export interface SessionTuning {
  /** Níveis a mais (ou a menos) que ele aceita na caça. */
  huntLevel: number;
  /** Peso do loot (0..1) contra a XP na escolha da caça. */
  lootWeight: number;
  /** Multiplica o estoque de poção que ele leva (quem quer upar rápido gasta mais). */
  potionStock: number;
  /** A partir de quantos níveis abaixo dele a presa já "não rende" (foco em XP). */
  weakGap: number;
  /** Vontade a mais de fazer grupo e de atacar jogadores (PK). */
  groupBias: number;
  pkBias: number;
}

export function sessionTuning(style: SessionStyle | undefined): SessionTuning {
  switch (style) {
    case 'leveler':
      return { huntLevel: 2, lootWeight: 0, potionStock: 1.4, weakGap: 5, groupBias: 0.15, pkBias: 0 };
    case 'looter':
      return { huntLevel: 0.5, lootWeight: 0.35, potionStock: 1.1, weakGap: 8, groupBias: 0, pkBias: 0 };
    case 'merchant':
      return { huntLevel: 0, lootWeight: 0.2, potionStock: 1, weakGap: 8, groupBias: 0, pkBias: 0 };
    case 'social':
      return { huntLevel: 1, lootWeight: 0, potionStock: 1.15, weakGap: 6, groupBias: 0.35, pkBias: 0 };
    case 'pker':
      return { huntLevel: 1, lootWeight: 0.1, potionStock: 1.25, weakGap: 6, groupBias: -0.1, pkBias: 0.45 };
    default:
      // equilibrado: caçando, o foco é subir de nível (presa mais forte, mais poção)
      return { huntLevel: 1, lootWeight: 0, potionStock: 1.15, weakGap: 6, groupBias: 0, pkBias: 0 };
  }
}

// ------------------------------------------------------------------ memória de mortes (vingança entre sessões)
export interface KillMemory {
  count: number;
  last: number;
}

/** Quem matou quem (id do personagem morto -> id do matador -> vezes e a última), enquanto o mundo existir. */
const kills = new WeakMap<object, Map<string, Record<string, KillMemory>>>();

function store(world: object): Map<string, Record<string, KillMemory>> {
  let m = kills.get(world);
  if (!m) kills.set(world, (m = new Map()));
  return m;
}

export function rememberKill(world: object, victimId: string, killerId: string, now: number): void {
  const mine = store(world).get(victimId) ?? {};
  const k = mine[killerId] ?? { count: 0, last: 0 };
  mine[killerId] = { count: k.count + 1, last: now };
  store(world).set(victimId, mine);
}

/** Ele matou de volta: a conta diminui (vingança cumprida). */
export function settleKill(world: object, victimId: string, killerId: string): void {
  const mine = store(world).get(victimId);
  const k = mine?.[killerId];
  if (!mine || !k) return;
  if (k.count <= 1) delete mine[killerId];
  else k.count -= 1;
}

/** Vingança feita (uma vez só): a conta com esse matador é apagada por inteiro e ele recomeça. */
export function forgetKiller(world: object, victimId: string, killerId: string): void {
  const mine = store(world).get(victimId);
  if (mine) delete mine[killerId];
}

/** A maior conta em aberto (quem mais o matou, com a mais recente desempatando), ou null. */
export function worstKiller(world: object, victimId: string): { id: string; count: number } | null {
  const mine = store(world).get(victimId);
  if (!mine) return null;
  let best: { id: string; count: number; last: number } | null = null;
  for (const [id, k] of Object.entries(mine))
    if (!best || k.count > best.count || (k.count === best.count && k.last > best.last)) best = { id, ...k };
  return best ? { id: best.id, count: best.count } : null;
}
