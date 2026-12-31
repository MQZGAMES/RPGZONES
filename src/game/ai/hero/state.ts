// Mutable state of a hero mind: what they are doing, remember and want.
import type { EquipSlot, HeroLineKey } from '../../../domain/entities/definitions';
import { setTarget } from '../../combat/combat';
import type { HeroEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { actorById, atWar } from '../../social/social';
import type { SessionPlan } from '../heroSession';
import { endRevenge } from './pvp';
import { potionsOf } from './supplies';

export type HeroMode =
  'decide' | 'hunt' | 'town' | 'train' | 'social' | 'retreat' | 'dead' | 'follow' | 'pk' | 'recover' | 'raid';

export type TownStep =
  | { kind: 'shop'; npcId: string; buyPotions?: boolean; upgrades?: boolean; trainingWeapon?: boolean }
  | { kind: 'bank'; op: 'withdraw' | 'deposit' | 'settle'; local?: boolean; amount?: number }
  | { kind: 'market' }
  | { kind: 'heal' };

export interface HeroBrainState {
  mode: HeroMode;
  /** Regra que decidiu o último passo (ver RULES em brain.ts): diagnóstico e placar. */
  rule?: string;
  nextThinkAt: number;
  modeUntil: number;
  /** Monstro que está caçando agora. */
  quarry: string | null;
  /** Centro da área de caça escolhida. */
  spot: { x: number; y: number } | null;
  town: TownStep[];
  /** Vila onde a viagem atual acontece (as paradas de banco e sacerdote são as dela). */
  townAnchor: { x: number; y: number } | null;
  /** De onde a viagem à vila partiu (para dimensionar os tempos-limite). */
  townFrom?: { x: number; y: number } | null;
  stepStartedAt: number;
  /** -1 (frustrado) .. 1 (empolgado): muda com vitórias, mortes e níveis. */
  mood: number;
  lastSpeech: Partial<Record<HeroLineKey, number>>;
  lastSpokeAt: number;
  lastHitBy: string | null;
  deadAt: number;
  /** Arma principal guardada durante o treino. */
  mainWeapon: string | null;
  trainStart: { sword: number; shielding: number } | null;
  lastPos: { x: number; y: number; at: number };
  /** O que fazer quando terminar a passagem pela vila. */
  after: HeroMode;
  failures: number;
  nextUpgradeTripAt: number;
  /** Tentativas de recuperar o saco de morte (perde tudo ao morrer: ele volta para buscar). */
  recoverTries: number;
  /** Início da visita à vila (limite total de tempo) e quando pode voltar por motivo não urgente. */
  townStartedAt: number;
  nextTownAt: number;
  /** Último destino pedido ao andar (evita replanejar o mesmo caminho a cada decisão). */
  walkReq: { x: number; y: number } | null;
  // ---- memória e personalidade em ação
  /** XP e tempo de caça por monstro (aprende onde rende mais) e mortes recentes por área. */
  areaStats: Record<string, { xp: number; ms: number; deaths: number; lastDeathAt: number }>;
  huntXp: number;
  huntStartedAt: number;
  /** Relação com cada personagem: -1 (inimigo) .. 1 (amigo). */
  affinity: Record<string, number>;
  /** Vingança: até quando quer revidar contra quem o matou. */
  grudge: { id: string; until: number } | null;
  /** Alvo do PK (quando decidiu atacar alguém). */
  pkTargetId: string | null;
  nextPkThinkAt: number;
  nextWhimAt: number;
  nextInviteAt: number;
  inviteSeenAt: number;
  nextGiftAt: number;
  /** Nome de quem o matou no PK (fala ao renascer). */
  pkLostTo: string | null;
  /** Desde quando o líder (humano) está parado — para não seguir alguém AFK para sempre. */
  leaderIdleSince: number;
  leaderLastPos: { x: number; y: number };
  /** Desde quando procura monstro sem achar (para trocar de ponto). */
  noTargetSince: number;
  /** Criaturas que ele evita caçar (por id) até o instante indicado: as que o mataram ou que se mostraram fortes demais. */
  avoid: Record<string, number>;
  /** Voltou machucado/morto: antes de caçar de novo passa na vila (cura, banco, poções). */
  prepare: boolean;
  /** Grupos entre heróis: quando deixa o grupo atual e quando pode formar/entrar em outro. */
  groupUntil: number;
  nextGroupAt: number;
  groupThinkAt?: number;
  /** Evita idas seguidas à vila só por munição quando não deu para comprar. */
  /** Coragem aprendida (-1..1): sobe a cada vitória e cai ao fugir ou morrer; muda quanto risco ele aceita. */
  bold: number;
  /** Poções de vida bebidas (instante, cura) nos últimos minutos: o consumo real decide quanto estocar. */
  drinkLog: { at: number; heal: number }[];
  /** Até quando a caça (ou o grupo) está "pesada": estoca mais poção e sente melhor o risco. */
  heavyUntil: number;
  /** Caçando num grupo de 3+ até este instante: leva mais poção (o grupo grande vai para as áreas mais difíceis). */
  bigGroupUntil?: number;
  /** Está sem recursos (poucas poções): caça só o que é folgado, com margem maior. */
  frugal: boolean;
  /** Motivo da última fuga (diagnóstico). */
  retreatWhy?: string;
  /** Motivo da última ida à vila (diagnóstico). */
  townWhy?: string;
  /** Próxima ida à vila só por falta de poções e quando pode reavaliar o saco de morte. */
  nextSupplyAt: number;
  nextGraveCheckAt: number;
  /** Modo "lurar": quando pode puxar de novo e até quando volta para o meio do grupo. */
  nextLureAt: number;
  lurePostUntil: number;
  /** Até quando a fuga está suspensa porque ele travou e precisa lutar para sobreviver. */
  fightBackUntil: number;
  /** Recuou, espalhou o bolo e virou para lutar: até este instante não desiste só porque há muitas atrás dele. */
  standUntil: number;
  /** Instantes dos últimos recuos: muitos seguidos no mesmo aperto = corre de vez para a cidade. */
  fieldRetreats: number[];
  /** Até quando está abrindo caminho (cercado, matando a criatura mais fraca do cerco para sair). */
  breakoutUntil: number;
  /** Quando abriu caminho pela última vez (cercado e querendo sair). */
  breakoutAt: number;
  /** Último dano recebido e desde quando ele apanha sem atacar nem andar (vigia contra o "parado apanhando"). */
  lastHurtAt?: number;
  passiveSince?: number;
  /** Última vez que não achou rota nenhuma até o abrigo na fuga (aí sim revidar faz sentido). */
  routeFailedAt?: number;
  /** Desde quando a vida está baixa com alguém batendo (a poção não está dando conta: hora de sair). */
  lowSince?: number;
  /** Na fuga: desde quando ninguém mais o persegue (despistou: respira e volta, sem ir até a vila). */
  clearSince?: number;
  /** Mago esperando a mana voltar antes de puxar a próxima criatura. */
  manaRest?: boolean;
  /** Vida nos últimos segundos (para notar quando ela despenca). */
  hpTrail?: { at: number; hp: number }[];
  /** Fuga: quando traçou o último trecho curto (longe das criaturas) e quando pode tentar de novo a rota longa. */
  escapeAt?: number;
  nextRouteAt?: number;
  /** Distância do alvo na última olhada (para saber se ele está fugindo). */
  chaseSeen?: { id: string; d: number; x?: number; y?: number };
  /** Chamado pelo grupo: larga o que está fazendo e vai até o líder (até este instante). */
  summonedUntil?: number;
  /** Paladin solo lurando: sentido em que circula, quando troca, e a criatura que está puxando agora. */
  kite?: { dir: 1 | -1; flipAt: number; pullId: string | null; pullUntil: number };
  /** Ida à vila pedida por você no painel do grupo (vale mesmo com o líder fora da vila). */
  townOrdered?: boolean;
  /** Formação "segurar posição" e o grupo lurando: o ponto onde ele fica parado. */
  holdAt?: { x: number; y: number } | null;
  summonTo?: string;
  /** Poções de mana bebidas (instante, mana): o consumo real decide o estoque de mana, como o de vida. */
  manaLog: { at: number; mana: number }[];
  /** Meta de equipamento: o próximo item que vale juntar dinheiro (não gasta em coisa pior no caminho). */
  goal: { itemId: string; price: number } | null;
  nextGoalAt: number;
  /** Peça vestida que ele quer evoluir na forja (guarda os materiais dela) e quando rever o plano. */
  forge: { plan: { slot: EquipSlot; itemId: string } | null; nextAt: number };
  /** Jogadores perigosos (mataram ou atacaram ele ou um colega): até quando evita/desconfia de cada um. */
  dangerous: Record<string, number>;
  nextDangerAt: number;
  /** Pedido de socorro ao grupo (quando pode pedir de novo). */
  nextHelpCallAt: number;
  /** Ordem tática do jogador (painel do grupo): atacar o alvo dele ou segurar a posição. */
  order:
    | { kind: 'attack'; targetId: string; until: number }
    | { kind: 'hold'; x: number; y: number; until: number }
    | null;
  /** Treino de nível mágico no tempo ocioso (mana cheia sem nada para fazer). */
  nextIdleTrainAt: number;
  /** Modo guerra: quem ele foi caçar, onde o viu por último, quando pode sair para outra caçada e o próximo olhar em volta. */
  raidTargetId?: string | null;
  raidIntel?: { x: number; y: number; at: number } | null;
  nextRaidAt?: number;
  nextWarThinkAt?: number;
  /** Correndo para a vila sem poção nenhuma, ignorando criaturas e personagens no caminho. */
  dryRun?: boolean;
  /** Morreu com caveira vermelha: compra o mais barato e caça com cuidado enquanto ela durar. */
  diedRed?: boolean;
  /** Último passo para fora de um quase-cerco (evita ficar dançando). */
  nearTrapAt?: number;
  /** Por que começou o PK atual (a vingança termina quando a briga acaba). */
  pkWhy?: 'greed' | 'revenge' | 'war';
  /** Pedido de ajuda à guilda contra um inimigo: até quando espera os chamados e quando pode pedir de novo. */
  warCallUntil?: number;
  nextWarCallAt?: number;
  /** Quando olha de novo se um aliado precisa de ajuda numa briga e se vale trair o grupo (cada um por si). */
  nextAssistAt?: number;
  nextBetrayAt?: number;
  /** Poções de vida ao começar a briga atual (mede o gasto) e tréguas: até quando não volta a atacar cada um. */
  pkPotions?: number;
  warTruce?: Record<string, number>;
  /** Briga com gente fora da guerra: desde quando ele está nela (sobrevive às entradas e saídas do modo pk). */
  feud?: { since: number; last: number } | null;
  /** Longe do grupo por um motivo já avisado (cidade, cura): ao voltar, ele avisa também. */
  partyTrip?: { at: number; why: string } | null;
  /** Líder herói: quando confere de novo se o grupo precisa repor junto. */
  nextPartyTripAt?: number;
  /** Fugindo de um personagem por estar sem poção (fora da guerra): de quem, desde quando e até quando. */
  fleeFrom?: { id: string; since: number; until: number } | null;
  /** Encurralado na fuga: luta até este instante mesmo sem poção. */
  corneredUntil?: number;
  /** A rixa espera ele se recuperar (poções e dinheiro): estocado, a vingança vira prioridade. */
  revengePending?: boolean;
  /** Jeito de gente: reação, pausas, sessão de jogo, AFK, conversa (ver heroHuman). */
  human: HumanState;
  /** Estilo de jogo desta sessão (sorteado a cada vez que ele entra no jogo; ver heroSession). */
  session?: SessionPlan;
  /** Unidades compradas no mercado para revender à loja nesta sessão (diagnóstico). */
  flipped?: number;
}

export interface HumanState {
  /** Quando ele percebeu cada coisa que pede reação (vida baixa, mana baixa): reage depois do tempo de reação. */
  noticed: Partial<Record<'potion' | 'mana', number>>;
  /** Último alvo (para notar quando ele morre e dar uma olhada na tela antes do próximo). */
  lastTarget: string | null;
  /** Olhando a tela (loot, próximo alvo) até este instante. */
  lookUntil: number;
  /** Fim da sessão de jogo atual (0 = ainda não sorteado). */
  sessionEnds: number;
  /** Saindo do jogo: indo para um lugar seguro para deslogar. */
  leaving: boolean;
  /** Pronto para deslogar (a simulação tira do mundo e marca a volta). */
  logoutReady: boolean;
  /** Ausente (AFK) até este instante. */
  afkUntil: number;
  /** Acabou de voltar de uma pausa: avisa no chat. */
  justBack: boolean;
  /** Fala marcada para depois (resposta "digitando"). */
  pendingSay: { key: HeroLineKey; vars: Record<string, string | number>; at: number } | null;
  /** Último cumprimento trocado com cada personagem. */
  greeted: Record<string, number>;
  /** Pequenas pausas na vila (olhando a loja, conferindo a mochila). */
  pauseUntil: number;
  nextFidgetAt: number;
}

export function newHumanState(): HumanState {
  return {
    noticed: {},
    lastTarget: null,
    lookUntil: 0,
    sessionEnds: 0,
    leaving: false,
    logoutReady: false,
    afkUntil: 0,
    justBack: false,
    pendingSay: null,
    greeted: {},
    pauseUntil: 0,
    nextFidgetAt: 0,
  };
}

export function newHeroBrain(): HeroBrainState {
  return {
    mode: 'decide',
    nextThinkAt: 0,
    modeUntil: 0,
    quarry: null,
    spot: null,
    town: [],
    stepStartedAt: 0,
    townAnchor: null,
    mood: 0.3,
    lastSpeech: {},
    lastSpokeAt: -Infinity,
    lastHitBy: null,
    deadAt: 0,
    mainWeapon: null,
    trainStart: null,
    lastPos: { x: 0, y: 0, at: 0 },
    after: 'decide',
    failures: 0,
    nextUpgradeTripAt: 0,
    recoverTries: 0,
    townStartedAt: 0,
    nextTownAt: 0,
    avoid: {},
    prepare: false,
    groupUntil: 0,
    nextGroupAt: 0,
    frugal: false,
    nextSupplyAt: 0,
    nextGraveCheckAt: 0,
    nextLureAt: 0,
    lurePostUntil: 0,
    fightBackUntil: 0,
    standUntil: 0,
    fieldRetreats: [],
    breakoutUntil: 0,
    breakoutAt: 0,
    bold: 0,
    drinkLog: [],
    heavyUntil: 0,
    walkReq: null,
    areaStats: {},
    huntXp: 0,
    huntStartedAt: 0,
    affinity: {},
    grudge: null,
    pkTargetId: null,
    nextPkThinkAt: 0,
    nextWhimAt: 0,
    nextInviteAt: 30000,
    inviteSeenAt: 0,
    nextGiftAt: 0,
    pkLostTo: null,
    leaderIdleSince: 0,
    leaderLastPos: { x: 0, y: 0 },
    noTargetSince: 0,
    manaLog: [],
    goal: null,
    nextGoalAt: 0,
    forge: { plan: null, nextAt: 0 },
    dangerous: {},
    nextDangerAt: 0,
    nextHelpCallAt: 0,
    order: null,
    nextIdleTrainAt: 0,
    human: newHumanState(),
  };
}

export const THINK_MS = 300;

export const TRAINING_WEAPON = 'training_sword';

export function setMode(w: World, h: HeroEntity, mode: HeroMode, durationMs = 0): void {
  const b = h.brain;
  if (b.mode === 'hunt' && mode !== 'hunt' && b.quarry) {
    const st = (b.areaStats[b.quarry] ??= { xp: 0, ms: 0, deaths: 0, lastDeathAt: -Infinity });
    st.xp += b.huntXp;
    st.ms += w.now - b.huntStartedAt;
  }
  if (mode === 'hunt') {
    b.huntXp = 0;
    b.huntStartedAt = w.now;
  }
  // saindo de uma briga de vingança que não terminou com a morte dele: a tentativa conta — a vingança é uma só
  if (mode !== 'pk' && b.mode === 'pk' && b.pkWhy === 'revenge' && b.grudge && b.grudge.id === b.pkTargetId) {
    const foe = actorById(w, b.pkTargetId);
    // (largou porque acabou a poção: a conta não fechou, fica para depois de se recuperar)
    if (foe && !foe.dead && !atWar(w) && potionsOf(w, h) === 0) b.revengePending = true;
    else if (foe && !foe.dead) endRevenge(w, h, foe, false);
  }
  if (mode !== 'pk') b.pkTargetId = null;
  if (mode !== 'follow') h.following = false;
  if (mode !== 'town') b.townOrdered = false;
  if (mode !== 'retreat') b.dryRun = false;
  h.brain.mode = mode;
  h.brain.modeUntil = durationMs ? w.now + durationMs : 0;
  h.brain.stepStartedAt = w.now;
  if (mode !== 'hunt' && mode !== 'train') setTarget(w, null);
}
