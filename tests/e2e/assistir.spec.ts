// Assistir outro personagem (ícone do olho na lista de online) e assumir o controle dele pelo perfil.
import { expect, test, type Page } from '@playwright/test';

type Hero = { id: string; name: string; x: number; y: number; dead: boolean };
type Me = { id: string; name: string; x: number; y: number };

const call = <T>(page: Page, fn: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([f, a]) => (window.__RPGZIM__ as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [fn, args] as const) as Promise<T>;
const ready = (page: Page) =>
  page.waitForFunction(() => (window.__RPGZIM__ as { ready?: () => boolean } | undefined)?.ready?.() === true, null, { timeout: 30_000 });
const heroNamed = async (page: Page, name: string) => (await call<Hero[]>(page, 'heroes')).find((h) => h.name === name)!;
const shot = (page: Page, project: string, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${project}-${name}.png` }) : Promise.resolve();

/** O personagem assistido está no meio da tela (a câmera acompanha a caminhada com uma pequena folga). */
async function expectCentered(page: Page, id: string) {
  const size = page.viewportSize()!;
  await expect
    .poll(async () => {
      const p = await call<{ x: number; y: number } | null>(page, 'screenOf', id);
      return p ? Math.max(Math.abs(p.x - size.width / 2) / size.width, Math.abs(p.y - size.height / 2) / size.height) : 1;
    })
    .toBeLessThan(0.2);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/favicon.png');
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((res) => {
      const r = indexedDB.deleteDatabase('rpgzones');
      r.onsuccess = r.onerror = r.onblocked = () => res();
    });
  });
  await page.goto('/?debug');
  await page.getByRole('button', { name: 'Novo personagem' }).click();
  await page.getByTestId('voc-knight').click();
  await page.getByTestId('name-input').fill('Dono');
  await page.getByRole('button', { name: 'Começar aventura' }).click();
  await ready(page);
});

test('olho na lista: a tela acompanha o outro personagem, o meu espera parado, e dá para trocar e voltar', async ({ page }, info) => {
  const target = await heroNamed(page, 'Boladex');
  const me = await call<Me>(page, 'player');
  await page.getByTestId('btn-players').click();
  await expect(page.getByTestId('players-panel')).toBeVisible();
  await shot(page, info.project.name, '1-lista');
  await page.getByTestId(`player-watch-${target.id}`).click();
  await expect(page.getByTestId('watch-status')).toBeVisible();
  await expect(page.getByTestId('watch-status')).toContainText('Boladex');
  await expect(page.getByTestId('players-panel')).toHaveCount(0);
  await expectCentered(page, target.id);
  await page.waitForTimeout(1000);
  await shot(page, info.project.name, '2-assistindo');

  // nem o toque no chão nem as teclas de andar mexem com o meu personagem
  const size = page.viewportSize()!;
  await page.mouse.click(size.width * 0.3, size.height * 0.45);
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(700);
  await page.keyboard.up('KeyD');
  const still = await call<Me>(page, 'player');
  expect([still.x, still.y]).toEqual([me.x, me.y]);
  expect((await call<{ watching: string | null }>(page, 'viewed')).watching).not.toBeNull();
  if (await page.getByTestId('profile-panel').count()) await page.keyboard.press('Escape');

  await page.getByTestId('watch-next').click();
  await expect.poll(async () => (await call<{ id: string }>(page, 'viewed')).id).not.toBe(target.id);
  await page.getByTestId('watch-prev').click();
  await expect.poll(async () => (await call<{ id: string }>(page, 'viewed')).id).toBe(target.id);

  await page.getByTestId('watch-stop').click();
  await expect(page.getByTestId('watch-hud')).toHaveCount(0);
  expect(await call(page, 'viewed')).toEqual({ id: me.id, watching: null, name: 'Dono' });
  await expectCentered(page, me.id);
});

test('perfil: controlar assume o personagem, a IA fica com o anterior, e os dois continuam salvos', async ({ page }, info) => {
  const target = await heroNamed(page, 'Boladex');
  await page.getByTestId('btn-players').click();
  await page.getByTestId(`player-watch-${target.id}`).click();
  await page.getByTestId('watch-profile').click();
  await expect(page.getByTestId('profile-name')).toHaveText('Boladex');
  await expect(page.getByTestId('profile-control')).toBeEnabled();
  await page.waitForTimeout(400);
  await shot(page, info.project.name, '3-perfil');
  await page.getByTestId('profile-control').click();

  await expect(page.getByTestId('watch-hud')).toHaveCount(0);
  await expect(page.getByTestId('profile-panel')).toHaveCount(0);
  await expect.poll(async () => (await call<Me>(page, 'player')).name).toBe('Boladex');
  const now = await call<Me>(page, 'player');
  expect(now.id).toBe(target.id);
  await expectCentered(page, now.id);
  await page.waitForTimeout(800);
  await shot(page, info.project.name, '4-controlando');

  // o anterior virou um personagem da IA e sai do lugar sozinho
  const old = await heroNamed(page, 'Dono');
  expect(old).toBeTruthy();
  await expect
    .poll(async () => {
      const h = await heroNamed(page, 'Dono');
      return Math.hypot(h.x - old.x, h.y - old.y);
    }, { timeout: 45_000 })
    .toBeGreaterThan(1);

  // o novo obedece: anda até um ponto escolhido e para lá, sem a IA levar ele embora
  await call(page, 'teleport', 216, 158);
  await call(page, 'walkTo', 218, 158);
  await expect.poll(async () => Math.round((await call<Me>(page, 'player')).x)).toBe(218);
  await page.waitForTimeout(1500);
  expect(Math.round((await call<Me>(page, 'player')).x)).toBe(218);

  // na lista, o anterior aparece como os outros
  await page.getByTestId('btn-players').click();
  await expect(page.getByTestId(`player-watch-${old.id}`)).toBeVisible();

  // salva e volta: a tela inicial tem os dois, e o Boladex continua onde parou
  await call(page, 'save');
  await page.waitForTimeout(500);
  await page.goto('/?debug');
  await expect(page.locator('button[data-testid^="slot-"]', { hasText: 'Dono' })).toBeVisible();
  await page.locator('button[data-testid^="slot-"]', { hasText: 'Boladex' }).click();
  await ready(page);
  const back = await call<Me>(page, 'player');
  expect(back.name).toBe('Boladex');
  expect(Math.round(back.x)).toBe(218);
  expect(await heroNamed(page, 'Dono')).toBeTruthy();
});

test('Esc fecha uma coisa por vez; se o assistido sai do jogo, a tela volta para o meu personagem', async ({ page }) => {
  const target = await heroNamed(page, 'Boladex');
  await page.getByTestId('btn-players').click();
  // tocar no nome abre o perfil direto da lista
  await page.getByTestId(`player-row-${target.id}-open`).click();
  await expect(page.getByTestId('profile-name')).toHaveText('Boladex');
  await page.getByTestId('profile-watch').click();
  await expect(page.getByTestId('watch-status')).toBeVisible();
  await page.getByTestId('watch-profile').click();
  await expect(page.getByTestId('profile-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('profile-panel')).toHaveCount(0);
  await expect(page.getByTestId('watch-status')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('watch-hud')).toHaveCount(0);

  await page.getByTestId('btn-players').click();
  await page.getByTestId(`player-watch-${target.id}`).click();
  await page.getByTestId('btn-players').click();
  await page.getByTestId(`player-logout-${target.id}`).click();
  await expect(page.getByTestId('watch-hud')).toHaveCount(0);
  expect((await call<{ name: string }>(page, 'viewed')).name).toBe('Dono');
});
