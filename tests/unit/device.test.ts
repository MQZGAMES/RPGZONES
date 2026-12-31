// Coisas do aparelho: preferências, economia de bateria, barra de progresso e registro de erros.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePrefs, DEFAULT_PREFS } from '../../src/integration/game-ui-bridge/prefs';
import { shouldSave } from '../../src/app/battery';
import { loading, progressAt } from '../../src/app/loading';
import { addEntry, errorLog, errorReport, recordError, redact } from '../../src/integration/errorLog';

describe('preferências', () => {
  it('mantém as antigas e completa as novas', () => {
    expect(parsePrefs({ zoomBias: 1, showFps: true, showLog: false })).toEqual({ ...DEFAULT_PREFS, zoomBias: 1, showFps: true, showLog: false });
  });
  it('registro estragado cai no padrão, campo a campo', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs({ gridSize: 'enorme' }).gridSize).toBe('large');
    expect(parsePrefs({ gridSize: 'small' }).gridSize).toBe('small');
    expect(parsePrefs({ zoomBias: 9, battery: 'sim', hotbarLayout: 3, showFps: true })).toEqual({ ...DEFAULT_PREFS, showFps: true });
  });
});

describe('economia de bateria', () => {
  it('automática só vale com pouca carga e fora da tomada', () => {
    expect(shouldSave('on', null)).toBe(true);
    expect(shouldSave('off', { level: 0.05, charging: false })).toBe(false);
    expect(shouldSave('auto', null)).toBe(false);
    expect(shouldSave('auto', { level: 0.15, charging: false })).toBe(true);
    expect(shouldSave('auto', { level: 0.15, charging: true })).toBe(false);
    expect(shouldSave('auto', { level: 0.6, charging: false })).toBe(false);
  });
});

describe('barra de progresso', () => {
  it('as etapas somam 100% e a barra não anda para trás', () => {
    expect(progressAt('engine')).toBe(0);
    expect(progressAt('scene', 1)).toBe(1);
    loading.restart('world');
    const start = loading.get().progress;
    loading.stage('art', 0.5);
    const mid = loading.get().progress;
    expect(mid).toBeGreaterThan(start);
    loading.stage('people');
    expect(loading.get().progress).toBe(mid);
  });
});

describe('registro de erros', () => {
  beforeEach(() => {
    vi.stubGlobal('__APP_VERSION__', 'teste');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    errorLog.clear();
  });
  it('conta os repetidos e guarda só os 20 últimos', () => {
    const e = { at: 1, kind: 'k', message: 'm', stack: '', version: 'v', context: '' };
    expect(addEntry(addEntry([], e), { ...e, at: 5 })).toMatchObject([{ count: 2, at: 1, lastAt: 5 }]);
    let list: ReturnType<typeof addEntry> = [];
    for (let i = 0; i < 30; i++) list = addEntry(list, { ...e, message: `m${i}` });
    expect(list).toHaveLength(20);
    expect(list.at(-1)!.message).toBe('m29');
  });
  it('nunca guarda a chave do GitHub', () => {
    expect(redact('falhou com ghp_abcDEF123456 e github_pat_11AA_bb')).toBe('falhou com ghp_*** e github_pat_***');
    recordError('promessa', new Error('Authorization: Bearer abcdefghijklmnop123'));
    expect(errorReport()).not.toContain('abcdefghijklmnop123');
  });
  it('o relatório traz mensagem, versão e situação do jogo', () => {
    errorLog.setContext(() => 'knight nível 12 em 10,20');
    recordError('simulação', new Error('quebrou'));
    recordError('simulação', new Error('quebrou'));
    errorLog.setContext(null);
    const r = errorReport();
    expect(r).toContain('Error: quebrou');
    expect(r).toContain('2 vezes');
    expect(r).toContain('versão teste');
    expect(r).toContain('knight nível 12');
  });
});
