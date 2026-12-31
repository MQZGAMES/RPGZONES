// Miolo do jogo que a tela inicial usa depois de já estar visível: dados, saves e áudio. É um arquivo à parte no build
// para o logotipo aparecer sem esperar por ele.
import { GAME_DATA } from '../../data';
import { PLAYER_START } from '../../data/maps/layout';
import { createBrowserRepository } from '../../game/persistence/repositories';
import { SaveService } from '../../game/persistence/SaveService';
import type { SaveFile } from '../../game/persistence/saveSchema';
import { AudioService } from '../../game/audio/AudioService';
import { SyncedSaveRepository } from '../../game/persistence/SyncedSaveRepository';
import { CloudAccount } from '../cloud';
import { ensureHeroSaves } from '../heroes';
import type { Services } from './services';

export { PLAYER_START };
export { createCharacter } from '../../domain/rules/character';
export { loadRosterFor } from '../heroes';

export async function createServices(touch: boolean): Promise<Services> {
  const local = await createBrowserRepository<SaveFile>();
  // local primeiro; com conta GitHub conectada, também sincroniza com o repositório privado do jogador
  const repo = new SyncedSaveRepository<SaveFile>(
    local,
    (f) => f.savedAt,
    (slotId, f) => ({ slotId, name: f.character.name, vocation: f.character.vocation, level: f.character.level, updatedAt: f.savedAt }),
    60_000,
    // ignora carimbos de tempo: parado na cidade não gera commits a cada minuto
    (f) => JSON.stringify({ ...f.character, updatedAt: 0, stats: { ...f.character.stats, playTimeMs: 0 } }),
  );
  const saves = new SaveService(repo, GAME_DATA, { ...PLAYER_START });
  const cloud = new CloudAccount(repo);
  const seasonReset = await ensureHeroSaves(saves, GAME_DATA);
  return { data: GAME_DATA, saves, audio: new AudioService(), touch, cloud, seasonReset };
}
