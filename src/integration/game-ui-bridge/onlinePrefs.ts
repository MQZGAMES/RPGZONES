// Quem entra logado com a IA: preferência deste aparelho (fora da sessão para a tela inicial não carregar a simulação).
/** Quem o jogador deixou logado/deslogado (id do personagem -> logado?). Sem registro, todos entram logados. */
const ONLINE_KEY = 'rpgzones:online';

/** Preferência de login com IA salva neste aparelho. */
export function onlinePrefs(): Record<string, boolean> {
  try {
    return (JSON.parse(localStorage.getItem(ONLINE_KEY) ?? '{}') as Record<string, boolean>) ?? {};
  } catch {
    return {};
  }
}

export function setOnlinePref(id: string, on: boolean): void {
  try {
    localStorage.setItem(ONLINE_KEY, JSON.stringify({ ...onlinePrefs(), [id]: on }));
  } catch {
    // sem armazenamento: vale só nesta partida
  }
}
