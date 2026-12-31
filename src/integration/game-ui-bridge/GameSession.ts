import { DEFAULT_AUTO, migrateAuto, type AutoSettings } from '../../game/ai/autoPlay';
import type { PlayerEntity } from '../../game/entities/types';
import type { InventorySortKey, SortDir } from '../../domain/rules/inventory';
// Sessão de jogo: liga simulação, persistência, áudio e interface. É a camada de integração explícita
// entre React e Phaser: o Phaser chama `frame()` a cada quadro; o React lê as stores e envia comandos.
import { parseHotbarEntry, type HotbarEntry } from '../../domain/rules/hotbar';
import type { CharacterState } from '../../domain/entities/character';
import type { EquipSlot } from '../../domain/entities/definitions';
import { materialOwned, type GearRef, type SacrificeRef } from '../../domain/rules/evolve';
import type { TradeLine } from '../../domain/rules/trade';
import { closeNpcWindows } from '../../game/simulation/World';
import type { GameData } from '../../domain/entities/gameData';
import { GameSimulation } from '../../game/simulation/GameSimulation';
import { regionAt, type GameMap } from '../../game/world/GameMap';
import type { SaveService } from '../../game/persistence/SaveService';
import type { AudioService } from '../../game/audio/AudioService';
import { buildSnapshot, catalogOf, itemView, type ItemView, type UiSnapshot } from './snapshot';
import { heroSnapshot } from '../../game/ai/heroes';
import { customHeroDef } from '../../data/heroes';
import { parseMarket } from '../../domain/rules/market';
import { SEASON } from '../../domain/rules/season';
import { createCharacter, validateName } from '../../domain/rules/character';
import type { VocationId } from '../../domain/value-objects/ids';

/** Máximo de personagens salvos (o mesmo da tela inicial). */
import type { CatalogItem } from '../../domain/rules/marketCatalog';
import type { HeroDef } from '../../domain/entities/definitions';
import { canDrink } from '../../domain/rules/potions';

/** Herói fixo do jogo (Boladex, Maguim...) ou um personagem criado pelo jogador jogando com a IA. */
function heroDefOf(data: GameData, c: CharacterState): HeroDef {
  return Object.values(data.heroes).find((d) => d.slotId === c.id) ?? customHeroDef(c);
}
import { canAttackActor, type PartySetting, type WarMode, type WorldPvpMode } from '../../game/social/social';
import { errorLog, recordError } from '../errorLog';
import { setOnlinePref } from './onlinePrefs';
import { createLocalStore, createSnapshotStore, type Panel, type Store, type UiLocalState } from './store';

const PUBLISH_MS = 80;
/** Com economia de bateria a interface atualiza menos vezes (eventos importantes continuam na hora). */
const PUBLISH_LOW_POWER_MS = 200;
/** Save automático (navegador) e, com conta conectada, envio ao GitHub: a cada 1 minuto. */
const AUTOSAVE_MS = 60000;

/** Assistindo outro: intervalo entre os avisos de que o seu personagem está apanhando. */
const OWN_HURT_WARN_MS = 8000;

export interface SessionOptions {
  data: GameData;
  map: GameMap;
  character: CharacterState;
  saves: SaveService;
  audio: AudioService;
  touch: boolean;
  /** Personagens que entram no jogo já logados, jogando com IA (os heróis por padrão). */
  heroes?: CharacterState[];
  /** Personagens salvos fora do jogo: aparecem na lista de online com a opção de logar. */
  offline?: CharacterState[];
  /** Callback ao sair para o menu. */
  onExit: () => void;
}

const AUTO_KEY = 'rpgzones:auto';
const MARKET_KEY = 'rpgzones:market';
export class GameSession {
  readonly sim: GameSimulation;
  readonly snapshot: Store<UiSnapshot>;
  readonly local: Store<UiLocalState>;
  readonly audio: AudioService;
  private readonly saves: SaveService;
  private readonly onExit: () => void;
  private version = 0;
  private dirty = true;
  private lastPublish = 0;
  private publishMs = PUBLISH_MS;
  private msgSeq = 0;
  private disposers: (() => void)[] = [];
  private autosaveTimer: ReturnType<typeof setInterval> | null = null;
  private frames = 0;
  private fpsAt = 0;
  private disposed = false;
  /** Registrado pela cena Phaser: trata um toque em coordenadas de tela (clientX/clientY). */
  private screenTapHandler: ((clientX: number, clientY: number) => void) | null = null;

  constructor(opts: SessionOptions) {
    let character = opts.character;
    // personagem salvo morto renasce no templo com a vida cheia
    const restore = character.health > 0;
    const heroes = (opts.heroes ?? [])
      .filter((hc) => hc.id !== character.id)
      .map((hc) => ({ hero: heroDefOf(opts.data, hc), character: hc }));
    let market;
    try {
      market = parseMarket(opts.data, JSON.parse(localStorage.getItem(MARKET_KEY) ?? 'null'));
    } catch {
      market = undefined;
    }
    this.sim = new GameSimulation({
      data: opts.data,
      map: opts.map,
      character,
      restorePosition: restore,
      heroes,
      clock: Date.now,
      market,
      // jogo de verdade: os heróis têm sessões (saem para uma pausa e voltam) e ficam AFK de vez em quando
      lifelike: true,
    });
    this.offline = (opts.offline ?? []).filter((c) => c.id !== character.id);
    character = this.sim.world.player.character;
    if (!restore) {
      character.health = this.sim.world.player.stats.maxHealth;
      character.mana = this.sim.world.player.stats.maxMana;
    }
    this.loadAuto(character);
    this.saves = opts.saves;
    this.audio = opts.audio;
    this.onExit = opts.onExit;
    this.snapshot = createSnapshotStore(buildSnapshot(this.sim, 0));
    this.local = createLocalStore(opts.touch);
    this.publishOffline();
    this.wireEvents();
    errorLog.setContext(() => {
      const p = this.sim.world.player;
      return `${p.character.vocation} nível ${p.character.level} em ${p.x},${p.y}; vida ${p.character.health}/${p.stats.maxHealth}; ${this.sim.world.heroes.size} heróis; ${this.local.get().fps} fps; painel ${this.local.get().panel ?? 'nenhum'}; toque ${this.local.get().touch ? 'sim' : 'não'}`;
    });
  }

  /** Personagens fora do jogo (o progresso salvo deles). */
  private offline: CharacterState[];
  private publishOffline(): void {
    this.local.update({
      offline: this.offline.map((c) => ({ id: c.id, name: c.name, vocation: c.vocation, level: c.level })),
    });
  }

  /** Loga um personagem salvo: ele entra no mundo jogando com a IA da vocação e do nível dele. */
  loginCharacter(id: string): boolean {
    const c = this.offline.find((x) => x.id === id);
    if (!c) return false;
    this.offline = this.offline.filter((x) => x !== c);
    const h = this.sim.addHero(heroDefOf(this.sim.world.data, c), structuredClone(c));
    setOnlinePref(id, true);
    this.publishOffline();
    this.pushMessage(`${h.character.name} entrou no jogo (joga sozinho com a IA).`, 'system');
    this.audio.play('ui');
    this.dirty = true;
    return true;
  }

  /**
   * Cria um personagem novo de dentro do jogo: nasce no templo, nível 1 com o kit da vocação, e já entra jogando com a
   * IA (aparece em Personagens online e pode ser deslogado ou escolhido na tela inicial depois). Devolve o erro, se houver.
   */
  async createAiCharacter(rawName: string, vocation: VocationId): Promise<string | null> {
    const invalid = validateName(rawName);
    if (invalid) return invalid;
    const name = rawName.trim().replace(/\s+/g, ' ');
    const w = this.sim.world;
    const taken = [
      w.human.character.name,
      ...[...w.heroes.values()].map((h) => h.character.name),
      ...this.sim.resting.map((r) => r.character.name),
      ...this.offline.map((c) => c.name),
    ].some((n) => n.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'));
    if (taken) return 'Já existe um personagem com esse nome.';
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `c-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const c = createCharacter(w.data, {
      id,
      name,
      vocation,
      now: Date.now(),
      position: { ...w.map.playerStart },
    });
    const h = this.sim.addHero(heroDefOf(w.data, c), structuredClone(c));
    setOnlinePref(id, true);
    this.pushMessage(
      `${h.character.name} (${w.data.vocations[vocation].name}) nasceu no templo e já está jogando com a IA.`,
      'system',
    );
    this.audio.play('ui');
    this.dirty = true;
    await this.saves.save(c).catch(() => undefined);
    return null;
  }

  /** Desloga um personagem que joga com IA: salva o progresso e tira do mundo. */
  async logoutCharacter(heroId: string): Promise<boolean> {
    const h = [...this.sim.world.heroes.values()].find((x) => x.hero.id === heroId || x.id === heroId);
    // em pausa: sai de vez (não volta sozinho)
    const resting = h ? null : this.sim.dropResting(heroId);
    if (!h && !resting) return false;
    const snap = h ? heroSnapshot(this.sim.world, h) : resting!;
    if (h) this.sim.removeHero(h.hero.id);
    this.offline = [...this.offline, snap];
    setOnlinePref(snap.id, false);
    this.publishOffline();
    this.pushMessage(`${snap.name} saiu do jogo.`, 'system');
    this.audio.play('ui');
    this.dirty = true;
    await this.saves.save(snap).catch(() => undefined);
    return true;
  }

  private saveMarket(): void {
    try {
      localStorage.setItem(MARKET_KEY, JSON.stringify({ ...this.sim.world.market, season: SEASON }));
    } catch {
      // sem armazenamento: o mercado vale só nesta partida
    }
  }

  /** Ajudas automáticas do personagem (salvas nele); sem nada salvo, as antigas do aparelho; senão os padrões. */
  private loadAuto(c: CharacterState): void {
    this.sim.setAuto({ ...DEFAULT_AUTO });
    const own = c.settings?.auto;
    if (own) return this.sim.setAuto(migrateAuto(own));
    try {
      const saved = JSON.parse(localStorage.getItem(AUTO_KEY) ?? 'null') as Record<string, unknown> | null;
      if (saved) this.sim.setAuto(migrateAuto(saved));
    } catch {
      // sem armazenamento: usa os padrões
    }
  }
  /** Ajudas automáticas (loot, poção e cura): de cada personagem — salvas nele e mantidas entre as sessões. */
  getAuto(): AutoSettings {
    return { ...this.sim.world.auto };
  }
  setAuto(patch: Partial<AutoSettings>): void {
    this.sim.setAuto(patch);
    this.dirty = true;
    const c = this.sim.world.human.character;
    c.settings = { ...c.settings, auto: { ...this.sim.world.auto } };
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }

  private wireEvents(): void {
    const ev = this.sim.events;
    const markDirty = () => (this.dirty = true);
    for (const type of [
      'damage',
      'heal',
      'itemsChanged',
      'goldChanged',
      'targetChanged',
      'lootChanged',
      'lootDropped',
      'dialogOpened',
      'shopOpened',
      'depotOpened',
      'partyInvite',
      'partyChanged',
      'socialChanged',
      'levelUp',
      'skillUp',
      'playerDied',
      'playerRespawned',
      'buffApplied',
      'spellCast',
      'regionEntered',
      'buildingChanged',
      'xpGained',
      'marketChanged',
      'heroesChanged',
    ] as const) {
      this.disposers.push(ev.on(type, markDirty));
    }
    this.disposers.push(
      ev.on('message', (m) => this.pushMessage(m.text, m.kind)),
      ev.on('actionFailed', (m) => {
        this.pushMessage(m.message, 'warning');
        this.audio.play('error');
      }),
      ev.on('regionEntered', (r) => {
        const reg0 = this.sim.world.map.regions.find((x) => x.id === r.regionId);
        const sub = reg0?.pz
          ? 'Área protegida'
          : reg0?.city
            ? 'Cidade — protegido só dentro das construções'
            : 'Área de caça — cuidado!';
        this.local.update({ banner: { id: ++this.msgSeq, title: r.name, subtitle: sub } });
      }),
      // (assistindo outro) o seu personagem ficou onde estava: avisa se ele apanha e volta para ele se ele cair
      ev.on('damage', (e) => {
        if (!this.watching || e.targetId !== this.sim.world.human.id || !e.sourceId) return;
        const now = performance.now();
        if (now - this.ownHurtWarnedAt < OWN_HURT_WARN_MS) return;
        this.ownHurtWarnedAt = now;
        this.local.update({
          pkToast: {
            id: ++this.msgSeq,
            text: `${this.sim.world.human.character.name} está sendo atacado! Toque em Voltar para defender.`,
            danger: true,
          },
        });
        this.audio.play('hurt');
      }),
      ev.on('playerDied', () => this.stopWatching()),
      ev.on('levelUp', (e) => this.local.update({ levelUp: { id: ++this.msgSeq, level: e.level } })),
      ev.on('pkNotice', (e) =>
        this.local.update({ pkToast: { id: ++this.msgSeq, text: e.text, danger: e.danger } }),
      ),
      ev.on('saveRequested', () => this.saves.requestSave(() => this.sim.snapshotCharacter())),
      ev.on('heroSaveRequested', (e) => this.saveHero(e.heroId)),
      ev.on('heroLoggedOut', (e) => {
        this.pushMessage(`${e.character.name} saiu do jogo (volta daqui a pouco).`, 'system');
        void this.saves.save(e.character).catch(() => undefined);
      }),
      ev.on('marketChanged', () => this.saveMarket()),
      ev.on('partyChanged', () => {
        const has = !!this.sim.world.social.party;
        // grupo formado pelo menu do personagem: abre os controles (pela lista de online ou pela troca, só avisa)
        if (has && !this.hadParty && !this.local.get().panel && !this.sim.world.human.scope.ui.trade)
          this.local.update({ partyPanel: true, actorMenu: null });
        if (!has) this.local.update({ partyPanel: false });
        this.hadParty = has;
      }),
      // falas de heróis próximos aparecem no registro de mensagens
      ev.on('speech', (e) => {
        const p = this.viewed;
        if (Math.max(Math.abs(e.position.x - p.x), Math.abs(e.position.y - p.y)) <= 12)
          this.pushMessage(`${e.name}: ${e.text}`, 'chat');
      }),
    );
  }

  pushMessage(text: string, kind: UiLocalState['messages'][number]['kind']): void {
    const msgs = [
      ...this.local.get().messages,
      { id: ++this.msgSeq, text, kind, at: performance.now() },
    ].slice(-30);
    this.local.update({ messages: msgs });
  }

  /** Chamado pela cena Phaser a cada quadro. */
  setLowPower(on: boolean): void {
    this.publishMs = on ? PUBLISH_LOW_POWER_MS : PUBLISH_MS;
  }

  frame(deltaMs: number): void {
    if (this.disposed) return;
    // um erro num quadro não pode parar o laço do motor (o jogo congelaria): registra e segue no próximo
    try {
      this.sim.update(deltaMs);
    } catch (e) {
      recordError('simulação', e);
    }
    const now = performance.now();
    this.frames++;
    if (now - this.fpsAt >= 1000) {
      this.local.update({ fps: Math.round((this.frames * 1000) / (now - this.fpsAt)) });
      this.frames = 0;
      this.fpsAt = now;
    }
    if (this.dirty || now - this.lastPublish >= this.publishMs) this.publish(now);
  }

  publish(now = performance.now()): void {
    this.dirty = false;
    this.lastPublish = now;
    this.checkCloseUps();
    this.syncMusic();
    const { watching, profile } = this.local.get();
    this.snapshot.set(buildSnapshot(this.sim, ++this.version, { watching, profile }));
  }

  start(): void {
    // roda no tempo ocioso do navegador (entre quadros) para nunca competir com a renderização
    const idle = (fn: () => void) =>
      typeof requestIdleCallback === 'function'
        ? requestIdleCallback(fn, { timeout: 2000 })
        : setTimeout(fn, 0);
    this.autosaveTimer = setInterval(() => idle(() => void this.saveNow()), AUTOSAVE_MS);
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        this.sim.setPaused(true);
        // celular: o app pode ser fechado em segundo plano; envia já para a nuvem
        void this.saveNow().then(() => this.saves.flushRemote(true));
      } else this.sim.setPaused(false);
    };
    const onPageHide = () => void this.saveNow().then(() => this.saves.flushRemote(true));
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    this.disposers.push(
      () => document.removeEventListener('visibilitychange', onHide),
      () => window.removeEventListener('pagehide', onPageHide),
    );
    this.local.update({ ready: true });
    this.syncMusic();
  }

  // ------------------------------------------------------------------ assistir e controlar outros personagens
  private ownHurtWarnedAt = -Infinity;
  private musicRegion: string | null = null;

  /** Personagem que você está assistindo (id), ou null jogando com o seu. */
  get watching(): string | null {
    return this.local.get().watching;
  }
  /** Quem está no centro da tela: o personagem assistido ou o seu. */
  get viewed(): PlayerEntity {
    const w = this.sim.world;
    return (this.watching && w.heroes.get(this.watching)) || w.human;
  }

  /** Música da região de quem está na tela. */
  private syncMusic(): void {
    const region = this.viewed.scope.ui.regionId ?? '';
    if (region === this.musicRegion) return;
    this.musicRegion = region;
    this.audio.setMusic(this.sim.world.map.regions.find((r) => r.id === region)?.music ?? 'town');
  }

  /** Quem estava na tela saiu do jogo (pausa ou deslogado): volta para o seu personagem e fecha o perfil dele. */
  private checkCloseUps(): void {
    const { watching, profile } = this.local.get();
    const has = (id: string | null) => !id || this.sim.world.heroes.has(id);
    if (!has(profile)) this.local.update({ profile: null });
    if (has(watching)) return;
    this.stopWatching();
    this.pushMessage('Quem você assistia saiu do jogo. Você voltou ao seu personagem.', 'system');
  }

  /** Começa a assistir um personagem online: a câmera vai para ele; o seu fica no mundo, parado onde está. */
  watch(id: string): boolean {
    const w = this.sim.world;
    const h = w.heroes.get(id);
    if (!h || w.human.dead) {
      this.audio.play('error');
      return false;
    }
    this.sim.setMoveVector(0, 0);
    w.human.queuedSpell = null;
    this.closeGameWindows();
    this.local.update({ watching: id, profile: null, panel: null, actorMenu: null, partyPanel: false });
    this.ownHurtWarnedAt = -Infinity;
    this.audio.play('ui');
    this.publish();
    return true;
  }
  stopWatching(): void {
    if (!this.watching) return;
    this.local.update({ watching: null, profile: null });
    this.audio.play('ui');
    this.dirty = true;
  }
  /** Perfil de um personagem online (vida, equipamento, o que está fazendo), com a opção de controlar. */
  openProfile(id: string): void {
    if (!this.sim.world.heroes.has(id)) return;
    this.local.update({ profile: id, actorMenu: null });
    this.audio.play('ui');
    this.publish();
  }
  closeProfile(): void {
    if (this.local.get().profile) this.local.update({ profile: null });
  }

  /**
   * Assume o controle do personagem, como se tivesse entrado no jogo com ele. O que você controlava continua no mundo,
   * jogando com a IA de onde estava. Os dois são salvos na hora.
   */
  controlCharacter(id: string): boolean {
    const w = this.sim.world;
    const old = w.human.character;
    if (!this.sim.controlHero(id, heroDefOf(w.data, old))) {
      this.pushMessage('Não dá para controlar esse personagem agora (ele caiu ou saiu do jogo).', 'warning');
      this.audio.play('error');
      this.checkCloseUps();
      return false;
    }
    const now = w.human.character;
    this.loadAuto(now);
    this.travelGoal = null;
    this.lastHeroTap = null;
    this.local.update({
      watching: null,
      profile: null,
      panel: null,
      actorMenu: null,
      partyPanel: false,
      levelUp: null,
      pkToast: null,
    });
    // os dois estão no jogo: ao entrar de novo, quem ficou com a IA continua jogando
    setOnlinePref(old.id, true);
    setOnlinePref(now.id, true);
    this.pushMessage(`Agora você controla ${now.name}. ${old.name} continua jogando com a IA.`, 'system');
    this.audio.play('ui');
    this.publish();
    void this.saveNow();
    return true;
  }

  private heroSavedAt = new Map<string, number>();
  private hadParty = false;
  private lastHeroTap: { id: string; at: number } | null = null;
  /** Salva o progresso de um herói (no máx. a cada 20 s, exceto `force`). */
  saveHero(heroId: string, force = false): Promise<void> {
    const h = [...this.sim.world.heroes.values()].find((x) => x.hero.id === heroId || x.id === heroId);
    if (!h) return Promise.resolve();
    const now = performance.now();
    if (!force && now - (this.heroSavedAt.get(h.hero.id) ?? -Infinity) < 20000) return Promise.resolve();
    this.heroSavedAt.set(h.hero.id, now);
    return this.saves.save(heroSnapshot(this.sim.world, h)).catch(() => undefined);
  }
  private saveHeroes(): Promise<void> {
    return Promise.all([...this.sim.world.heroes.values()].map((h) => this.saveHero(h.hero.id, true))).then(
      () => undefined,
    );
  }

  async saveNow(): Promise<void> {
    if (this.disposed) return;
    void this.saveHeroes();
    this.local.update({ saving: true });
    try {
      await this.saves.flush(() => this.sim.snapshotCharacter());
      this.local.update({ saving: false, lastSaved: Date.now() });
    } catch {
      this.local.update({ saving: false });
      this.pushMessage('Não foi possível salvar o progresso neste navegador.', 'warning');
    }
  }

  async exitToMenu(): Promise<void> {
    await this.saveNow();
    await this.saves.flushRemote();
    this.onExit();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.autosaveTimer) clearInterval(this.autosaveTimer);
    for (const d of this.disposers) d();
    this.disposers = [];
    this.sim.events.clear();
    this.audio.setMusic(null);
    errorLog.setContext(null);
  }

  // ------------------------------------------------------------------ comandos da interface
  setPanel(panel: Panel): void {
    const cur = this.local.get().panel;
    const next = cur === panel ? null : panel;
    this.local.update({ panel: next });
    this.sim.setPaused(false);
    this.audio.play('ui');
  }
  /** Abre o bestiário na criatura pedida (por cima da janela que estiver aberta: fechar volta para ela). */
  openBestiary(monsterId: string | null = null): void {
    this.local.update({ panel: 'bestiary', bestiaryRef: monsterId ? { kind: 'creature', id: monsterId } : null });
    this.audio.play('ui');
  }
  /** Abre o bestiário na página do item: onde conseguir, como melhorar e para que serve. */
  openItemGuide(itemId: string): void {
    this.local.update({ panel: 'bestiary', bestiaryRef: { kind: 'item', id: itemId } });
    this.audio.play('ui');
  }
  /** O item como o seu personagem o vê agora (preços, comparação) e quantos ele tem (vestido, na mochila e no banco). */
  itemInfo(itemId: string): { item: ItemView; owned: number } {
    const c = this.sim.world.human.character;
    const worn = Object.values(c.equipment).filter((s) => s?.itemId === itemId).length;
    return { item: itemView(this.sim, { itemId, count: 1 }), owned: materialOwned(c, itemId) + worn };
  }
  /** Vai andando até a criatura (o ponto onde ela surge mais perto de você). */
  travelToMonster(monsterId: string): boolean {
    const p = this.monsterPlaces(monsterId)[0];
    return !!p && this.travelTo(p.x, p.y);
  }
  /** Vai andando até o morador da vila (loja, forja). */
  travelToNpc(npcId: string): boolean {
    const n = this.sim.world.npcs.get(npcId);
    return !!n && this.travelTo(n.x, n.y);
  }
  /** Regiões onde a criatura vive, com o ponto de surgimento mais perto de você em cada uma. */
  monsterPlaces(monsterId: string): { region: string; x: number; y: number; distance: number }[] {
    const w = this.sim.world;
    const best = new Map<string, { region: string; x: number; y: number; distance: number }>();
    for (const s of w.map.spawns) {
      if (s.monsterId !== monsterId) continue;
      const region = regionAt(w.map, s.x, s.y)?.name ?? 'Terras selvagens';
      const distance = Math.max(Math.abs(s.x - w.human.x), Math.abs(s.y - w.human.y));
      const cur = best.get(region);
      if (!cur || distance < cur.distance) best.set(region, { region, x: s.x, y: s.y, distance });
    }
    return [...best.values()].sort((a, b) => a.distance - b.distance);
  }
  closeOverlays(): boolean {
    if (this.local.get().profile) {
      this.closeProfile();
      return true;
    }
    if (this.local.get().panel) {
      this.local.update({ panel: null });
      return true;
    }
    if (this.local.get().partyPanel || this.local.get().actorMenu) {
      this.local.update({ partyPanel: false, actorMenu: null });
      return true;
    }
    if (this.closeGameWindows()) return true;
    if (this.watching) {
      this.stopWatching();
      return true;
    }
    return false;
  }
  /** Fecha as janelas abertas no mundo (conversa, loja, banco, mercado, forja, troca, loot). */
  private closeGameWindows(): boolean {
    const w = this.sim.world;
    if (!(w.ui.dialog || w.ui.shop || w.ui.depot || w.ui.market || w.ui.forge || w.ui.trade || w.ui.lootId)) return false;
    w.ui.dialog = null;
    w.ui.trade = null;
    closeNpcWindows(w);
    w.ui.lootId = null;
    this.dirty = true;
    return true;
  }
  setScreenTapHandler(fn: ((clientX: number, clientY: number) => void) | null): void {
    this.screenTapHandler = fn;
  }
  /** Toque no mini mapa: caminha até o ponto (fecha o painel para ver a viagem). */
  travelTo(x: number, y: number): boolean {
    const ok = this.sim.travelTo(x, y);
    if (ok) {
      this.travelGoal = this.sim.world.player.pathGoal;
      this.audio.play('ui');
    } else this.audio.play('error');
    this.dirty = true;
    return ok;
  }
  private travelGoal: { x: number; y: number } | null = null;
  /** "Ir até" o personagem (lista de online): fecha o painel e vai andando até ele. */
  goToActor(id: string): boolean {
    const ok = this.sim.goToActor(id);
    this.audio.play(ok ? 'ui' : 'error');
    if (ok) this.setPanel(null);
    this.dirty = true;
    return ok;
  }
  stopGoTo(): void {
    this.sim.goToId = null;
    this.sim.stop();
    this.dirty = true;
  }
  /** Posições para o mini mapa (lidas a cada poucos décimos de segundo, fora do snapshot). */
  minimapState(): {
    width: number;
    height: number;
    you: { x: number; y: number };
    party: { id: string; name: string; x: number; y: number; leader: boolean }[];
    goal: { x: number; y: number } | null;
    regions: { name: string; x: number; y: number }[];
    heroes: {
      id: string;
      name: string;
      x: number;
      y: number;
      vocation: string;
      inParty: boolean;
      dead: boolean;
    }[];
    npcs: { id: string; name: string; x: number; y: number }[];
    bags: { id: string; x: number; y: number; mine: boolean }[];
  } {
    const w = this.sim.world;
    const p = w.human;
    const party = w.social.party;
    const goal = p.path?.length ? (this.travelGoal ?? p.pathGoal) : null;
    if (!p.path?.length) this.travelGoal = null;
    return {
      width: w.map.width,
      height: w.map.height,
      you: { x: p.x, y: p.y },
      party: (party?.members ?? [])
        .filter((id) => id !== p.id)
        .flatMap((id) => {
          const a = w.heroes.get(id);
          return a ? [{ id, name: a.character.name, x: a.x, y: a.y, leader: party!.leaderId === id }] : [];
        }),
      heroes: [...w.heroes.values()].map((a) => ({
        id: a.id,
        name: a.character.name,
        x: a.x,
        y: a.y,
        vocation: a.character.vocation,
        inParty: !!party?.members.includes(a.id),
        dead: a.dead,
      })),
      npcs: [...w.npcs.values()].map((n) => ({ id: n.id, name: n.def.name, x: n.x, y: n.y })),
      // saco de morte do jogador (ou o último loot largado por ele) em destaque; sacos de monstros não poluem o mapa
      bags: [...w.lootBags.values()]
        .filter((l) => l.ownerId === p.id)
        .map((l) => ({ id: l.id, x: l.x, y: l.y, mine: true })),
      goal,
      regions: w.map.regions
        .filter((r) => r.priority >= 1 && r.w * r.h < w.map.width * w.map.height * 0.5)
        .map((r) => ({ name: r.name, x: r.x + r.w / 2, y: r.y + r.h / 2 })),
    };
  }
  /** Toque/clique no mapa (camada de entrada da interface), em coordenadas da janela. */
  tapScreen(clientX: number, clientY: number): void {
    this.screenTapHandler?.(clientX, clientY);
  }
  private screenLocator: ((id: string) => { x: number; y: number } | null) | null = null;
  setScreenLocator(fn: ((id: string) => { x: number; y: number } | null) | null): void {
    this.screenLocator = fn;
  }
  /** Onde uma entidade aparece na janela (coordenadas de cliente), ou null se fora da tela. */
  screenOf(id: string): { x: number; y: number } | null {
    return this.screenLocator?.(id) ?? null;
  }
  private screenHoverHandler: ((clientX: number, clientY: number) => boolean) | null = null;
  setScreenHoverHandler(fn: ((clientX: number, clientY: number) => boolean) | null): void {
    this.screenHoverHandler = fn;
  }
  /** Há algo clicável (monstro, NPC, personagem) sob o ponteiro? */
  hoverScreen(clientX: number, clientY: number): boolean {
    return this.screenHoverHandler?.(clientX, clientY) ?? false;
  }
  /** Toque numa criatura do mapa: herói abre o menu; monstro/NPC segue o comportamento normal. */
  tapEntity(id: string): void {
    // assistindo: tocar num personagem abre o perfil dele; criaturas e moradores não respondem
    if (this.watching) return this.openProfile(id);
    if (this.sim.world.heroes.has(id)) {
      const now = performance.now();
      const w = this.sim.world;
      const hero = w.heroes.get(id)!;
      // toque duplo: ataca (com PK ligado, ou treino liberado no grupo); toque simples: menu discreto
      if (this.lastHeroTap?.id === id && now - this.lastHeroTap.at < 420) {
        this.lastHeroTap = null;
        if (!canAttackActor(w, w.human, hero)) {
          this.sim.setTarget(id);
          this.local.update({ actorMenu: null });
          this.dirty = true;
          return;
        }
      }
      this.lastHeroTap = { id, at: now };
      // toque simples sempre abre (não alterna): fechar é no X ou tocando em outro lugar do mapa
      if (this.local.get().actorMenu !== id) {
        this.local.update({ actorMenu: id });
        this.audio.play('ui');
      }
      return;
    }
    this.sim.tapEntity(id);
  }
  closeActorMenu(): void {
    if (this.local.get().actorMenu) this.local.update({ actorMenu: null });
  }
  talkTo(id: string): void {
    this.sim.talkTo(id);
  }
  attackActor(id: string): void {
    this.sim.setTarget(id);
    this.local.update({ actorMenu: null });
    this.dirty = true;
  }
  partyInvite(id: string): void {
    if (this.sim.partyInvite(id)) this.audio.play('ui');
    const w = this.sim.world;
    const hero = w.heroes.get(id);
    if (hero && w.social.party?.members.includes(id)) {
      const far = Math.max(Math.abs(hero.x - w.human.x), Math.abs(hero.y - w.human.y)) > 4;
      if (far) this.pushMessage(`${hero.character.name} está vindo até você (veja no mini mapa).`, 'system');
    }
    this.dirty = true;
  }
  partyAccept(): void {
    this.sim.partyAccept();
    this.dirty = true;
  }
  partyDecline(): void {
    this.sim.partyDecline();
    this.dirty = true;
  }
  partyLeave(): void {
    this.sim.partyLeave();
    this.dirty = true;
  }
  partyKick(id: string): void {
    this.sim.partyKick(id);
    this.dirty = true;
  }
  partyOrder(kind: 'attack' | 'town'): void {
    this.audio.play(this.sim.partyOrder(kind) ? 'ui' : 'error');
    this.dirty = true;
  }
  partyCall(id: string): void {
    this.audio.play(this.sim.partyCall(id) ? 'ui' : 'error');
    this.dirty = true;
  }
  partyPassLeader(id: string): void {
    this.sim.partyPassLeader(id);
    this.dirty = true;
  }
  configureParty(patch: PartySetting): void {
    this.sim.configureParty(patch);
    this.audio.play('ui');
    this.dirty = true;
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }
  disbandParty(): void {
    this.sim.disbandParty();
    this.local.update({ partyPanel: false });
    this.dirty = true;
  }
  setPartyPanel(open: boolean): void {
    this.local.update({ partyPanel: open, actorMenu: null });
  }
  setWorldPvp(mode: WorldPvpMode): void {
    this.sim.setWorldPvp(mode);
    this.audio.play(mode === 'off' ? 'ui' : 'error');
    this.dirty = true;
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }
  setPvp(on: boolean): void {
    this.sim.setPvp(on);
    this.audio.play(on ? 'error' : 'ui');
    this.dirty = true;
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }
  setWar(mode: WarMode): void {
    this.sim.setWar(mode);
    this.audio.play(mode === 'off' ? 'ui' : 'error');
    this.dirty = true;
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }
  setAttackStance(stance: 'chase' | 'stand' | 'distance'): void {
    this.sim.setAttackStance(stance);
    this.audio.play('ui');
    this.dirty = true;
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }
  setStandAttack(stand: boolean): void {
    this.sim.setStandAttack(stand);
    this.audio.play('ui');
    this.dirty = true;
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }
  move(x: number, y: number): void {
    if (this.watching) return this.sim.setMoveVector(0, 0); // assistindo: o seu personagem espera parado
    this.sim.setMoveVector(x, y);
  }
  /** Usa o atalho: magia, item da mochila ou poção automática. Atalho vazio abre a configuração. */
  useSlot(index: number): void {
    const e = parseHotbarEntry(this.sim.world.player.character.hotbar[index]);
    if (!e) {
      this.setPanel('hotbar');
      return;
    }
    if (e.kind === 'spell') return this.cast(e.id);
    if (e.kind === 'potion') return this.quickPotion(e.id);
    if (!this.sim.useItemById(e.id)) this.audio.play('error');
    this.dirty = true;
  }
  /** Soltou um atalho que estava pressionado: a magia que ficou na fila (alvo fora de alcance) não dispara depois. */
  cancelQueuedSpell(): void {
    this.sim.world.player.queuedSpell = null;
  }
  sortInventory(key: InventorySortKey, dir: SortDir): void {
    this.sim.sortInventory(key, dir);
    this.audio.play('ui');
    this.dirty = true;
  }
  dropMany(indices: readonly number[]): void {
    this.sim.dropMany(indices);
    this.dirty = true;
  }
  setSellLocks(itemIds: readonly string[], locked: boolean): void {
    this.sim.setSellLocks(itemIds, locked);
  }
  setSellLocksAt(indices: readonly number[], locked: boolean): void {
    this.sim.setSellLocksAt(indices, locked);
    this.audio.play('ui');
    this.dirty = true;
  }
  organizeInventory(): void {
    this.sim.organizeInventory();
    this.dirty = true;
  }
  cast(spellId: string): void {
    if (this.sim.castSpell(spellId)) this.dirty = true;
  }
  cycleTarget(): void {
    this.sim.cycleTarget();
    this.dirty = true;
  }
  cycleActorSelection(): void {
    this.sim.cycleActorSelection();
    this.audio.play('ui');
    this.dirty = true;
  }
  clearTarget(): void {
    this.sim.setTarget(null);
  }
  interact(): void {
    if (this.sim.interact()) this.audio.play('ui');
    this.dirty = true;
  }
  quickPotion(kind: 'health' | 'mana'): void {
    const id = this.pickPotion(kind);
    if (!id) {
      this.pushMessage(kind === 'health' ? 'Sem poções de vida.' : 'Sem poções de mana.', 'warning');
      this.audio.play('error');
      return;
    }
    this.sim.useItemById(id);
    this.dirty = true;
  }
  /** Escolhe a menor poção que cobre o que falta; se nenhuma cobre, a mais forte disponível. */
  private pickPotion(kind: 'health' | 'mana'): string | undefined {
    const w = this.sim.world;
    const c = w.player.character;
    const missing = kind === 'health' ? w.player.stats.maxHealth - c.health : w.player.stats.maxMana - c.mana;
    const owned = [...new Set(c.inventory.filter((s) => s).map((s) => s!.itemId))]
      .map((id) => ({
        id,
        v: (kind === 'health' ? w.data.items[id]?.use?.heal : w.data.items[id]?.use?.mana) ?? 0,
        other: kind === 'health' ? w.data.items[id]?.use?.mana : w.data.items[id]?.use?.heal,
      }))
      .filter(
        (p) =>
          p.v > 0 &&
          !p.other &&
          w.data.items[p.id]?.type === 'potion' &&
          canDrink(w.data.items[p.id], c.level),
      )
      .sort((a, b) => a.v - b.v);
    return (owned.find((p) => p.v >= missing * 0.8) ?? owned[owned.length - 1])?.id;
  }
  useItem(index: number): void {
    this.sim.useItem(index);
    this.dirty = true;
  }
  equip(index: number): boolean {
    const ok = this.sim.equip(index);
    if (ok) this.audio.play('equip');
    this.dirty = true;
    return ok;
  }
  unequip(slot: EquipSlot): void {
    if (this.sim.unequip(slot)) this.audio.play('equip');
    this.dirty = true;
  }
  drop(index: number): void {
    this.sim.drop(index);
    this.dirty = true;
  }
  dialogChoose(i: number): void {
    this.sim.dialogChoose(i);
    this.audio.play('ui');
    this.dirty = true;
  }
  closeDialog(): void {
    this.sim.closeDialog();
    this.dirty = true;
  }
  closeShop(): void {
    this.sim.closeShop();
    this.dirty = true;
  }
  closeDepot(): void {
    this.sim.closeDepot();
    this.dirty = true;
  }
  /** Abre a troca de itens com o personagem tocado. */
  openTrade(id: string): void {
    const ok = this.sim.openTrade(id);
    if (ok) this.local.update({ actorMenu: null, partyPanel: false });
    this.audio.play(ok ? 'ui' : 'error');
    this.dirty = true;
  }
  closeTrade(): void {
    this.sim.closeTrade();
    this.dirty = true;
  }
  trade(give: readonly TradeLine[], take: readonly TradeLine[]): boolean {
    const ok = this.sim.trade(give, take);
    this.audio.play(ok ? 'pickup' : 'error');
    this.dirty = true;
    return ok;
  }
  depotDeposit(invIndex: number): boolean {
    const ok = this.sim.depotDeposit(invIndex);
    if (ok) this.audio.play('pickup');
    this.dirty = true;
    return ok;
  }
  depotWithdraw(depotIndex: number): boolean {
    const ok = this.sim.depotWithdraw(depotIndex);
    if (ok) this.audio.play('pickup');
    this.dirty = true;
    return ok;
  }
  private marketAct(ok: boolean, sound: 'coin' | 'pickup' = 'coin'): boolean {
    this.audio.play(ok ? sound : 'error');
    this.dirty = true;
    return ok;
  }
  /** Catálogo do mercado (categorias, atributos): fixo para os dados do jogo. */
  marketCatalog(): CatalogItem[] {
    return catalogOf(this.sim.world.data);
  }
  /** Na loja: compra no mercado o que está anunciado mais barato que o preço da loja. */
  marketBuyAtShop(itemId: string, qty: number): boolean {
    return this.marketAct(this.sim.marketBuyAtShop(itemId, qty));
  }
  marketShopTrade(side: 'buy' | 'sell', itemId: string, qty: number): boolean {
    return this.marketAct(this.sim.marketShopTrade(side, itemId, qty));
  }
  marketBuyNow(itemId: string, qty: number, maxPrice?: number): boolean {
    return this.marketAct(this.sim.marketBuyNow(itemId, qty, maxPrice));
  }
  marketSellNow(itemId: string, qty: number, minPrice?: number): boolean {
    return this.marketAct(this.sim.marketSellNow(itemId, qty, minPrice));
  }
  marketOffer(side: 'sell' | 'buy', itemId: string, qty: number, price: number): boolean {
    return this.marketAct(
      this.sim.marketOffer(side, itemId, qty, price),
      side === 'sell' ? 'coin' : 'pickup',
    );
  }
  /** Vender tudo rápido: anuncia tudo o que tem desses itens pelo preço sugerido (travados só com `includeKept`). */
  marketSellAll(itemIds: readonly string[], includeKept = false): boolean {
    return this.marketAct(this.sim.marketSellAll(itemIds, includeKept));
  }
  marketCancel(offerId: string): boolean {
    return this.marketAct(this.sim.marketCancel(offerId), 'pickup');
  }
  marketTakeParcels(): boolean {
    return this.marketAct(this.sim.marketTakeParcels(), 'pickup');
  }
  closeMarket(): void {
    this.sim.closeMarket();
    this.dirty = true;
  }
  closeForge(): void {
    this.sim.closeForge();
    this.dirty = true;
  }
  evolveGear(target: GearRef, sacrifice?: SacrificeRef): boolean {
    const ok = this.sim.evolveGear(target, sacrifice);
    this.audio.play(ok ? 'levelup' : 'error');
    this.dirty = true;
    return ok;
  }
  depotDepositAll(): void {
    if (this.sim.depotDepositAll()) this.audio.play('pickup');
    this.dirty = true;
  }
  bankGold(op: 'deposit' | 'withdraw', amount: number): void {
    if (this.sim.bankGold(op, amount)) this.audio.play('coin');
    this.dirty = true;
  }
  buy(itemId: string, qty: number): void {
    if (this.sim.buy(itemId, qty)) this.audio.play('coin');
    this.dirty = true;
  }
  sell(itemId: string, qty: number): void {
    if (this.sim.sell(itemId, qty)) this.audio.play('coin');
    this.dirty = true;
  }
  setSellLock(itemId: string, locked: boolean, at?: { index: number } | { slot: EquipSlot }): void {
    this.sim.setSellLock(itemId, locked, at);
    this.audio.play('ui');
    this.dirty = true;
  }
  sellAll(): void {
    if (this.sim.sellAll()) this.audio.play('coin');
    this.dirty = true;
  }
  takeLoot(
    which: 'all' | 'gold' | { bagId: string; index: number } | { refs: { bagId: string; index: number }[] },
  ): void {
    this.sim.takeLoot(which);
    this.audio.play('pickup');
    this.dirty = true;
  }
  closeLoot(): void {
    this.sim.closeLoot();
    this.dirty = true;
  }
  respawn(): void {
    this.sim.respawn();
    this.dirty = true;
  }
  /** Troca o conjunto de favoritos de atalhos (0 a 2); sem argumento, vai para o próximo. */
  setHotbarSet(to?: number): void {
    if (!this.sim.setHotbarSet(to)) return;
    this.audio.play('ui');
    this.dirty = true;
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }
  setHotbar(index: number, entry: HotbarEntry): void {
    this.sim.setHotbar(index, entry);
    this.dirty = true;
    this.saves.requestSave(() => this.sim.snapshotCharacter());
  }
}
