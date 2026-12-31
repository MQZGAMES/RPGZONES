// Telas da versão 0.2: forja, bestiário, comparação na loja e os dois formatos de atalhos no celular.
import { expect, test, type Page } from '@playwright/test';

const call = <T>(page: Page, fn: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([f, a]) => (window.__RPGZIM__ as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [fn, args] as const) as Promise<T>;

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
  await page.getByTestId('name-input').fill('Forjador');
  await page.getByRole('button', { name: 'Começar aventura' }).click();
  await page.waitForFunction(() => (window.__RPGZIM__ as { ready?: () => boolean } | undefined)?.ready?.() === true, null, { timeout: 30_000 });
});

async function talkToSmith(page: Page) {
  const n = (await call<{ id: string; x: number; y: number }[]>(page, 'npcs')).find((x) => x.id === 'npc:smith')!;
  await call(page, 'teleport', n.x, n.y + 2);
  await call(page, 'openActorMenu', n.id);
}
const mainHand = async (page: Page) => (await call<{ equipment: Record<string, { itemId: string }> }>(page, 'player')).equipment.mainHand!.itemId;

test('forja: junta os materiais, evolui a espada para Rara e para Épica, e continua depois de recarregar', async ({ page }) => {
  await call(page, 'give', { sword_steel_rare: 1 }, { level: 20, gold: 30000, equip: ['sword_iron'] });
  await talkToSmith(page);
  await page.getByRole('button', { name: 'Evoluir equipamento' }).click();
  await expect(page.getByTestId('forge-panel')).toBeVisible();
  await page.getByTestId('forge-piece-slot-mainHand').click();
  await expect(page.getByTestId('forge-evolve')).toBeDisabled();
  for (const quality of ['rare', 'epic']) {
    const mats = await page.locator('[data-testid^="forge-have-"]').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.testid!.slice('forge-have-'.length)));
    expect(mats.length).toBe(quality === 'rare' ? 2 : 3);
    await call(page, 'give', Object.fromEntries(mats.map((m) => [m, 40])));
    await expect(page.getByTestId('forge-evolve')).toBeEnabled();
    // toque duplo: só uma evolução
    await page.getByTestId('forge-evolve').dblclick();
    await expect.poll(() => mainHand(page)).toBe(`sword_iron_${quality}`);
    await page.waitForTimeout(800);
  }
  // a peça Rara foi consumida
  const { inventory } = await call<{ inventory: { itemId: string }[] }>(page, 'player');
  expect(inventory.some((s) => s.itemId === 'sword_steel_rare')).toBe(false);
  await call(page, 'save');
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByText('Forjador').first().click();
  await page.waitForFunction(() => (window.__RPGZIM__ as { ready?: () => boolean } | undefined)?.ready?.() === true, null, { timeout: 30_000 });
  expect(await mainHand(page)).toBe('sword_iron_epic');
});

test('bestiário: procura pelo item, mostra fraqueza e saque, e leva até a criatura', async ({ page }) => {
  await page.getByTestId('btn-bestiary').click();
  await page.getByTestId('bestiary-search').fill('fragmento de osso');
  await page.getByTestId('bestiary-skeleton').click();
  await expect(page.getByTestId('bestiary-weakness')).toContainText('Sagrado +50%');
  await expect(page.getByTestId('bestiary-loot')).toContainText('Fragmento de Osso');
  await page.getByTestId('bestiary-go').first().click();
  await expect(page.getByTestId('bestiary-panel')).toBeHidden();
  await expect.poll(() => call<boolean>(page, 'idle')).toBe(false);
});

test('mobile: atalhos em arco pelo menu; o toque entre os botões não anda; a escolha fica depois de recarregar', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'só no toque');
  await expect(page.getByTestId('touch-grid')).toBeVisible(); // o padrão continua sendo a grade
  await page.getByTestId('btn-settings').click();
  await page.getByTestId('hotbar-layout-arc').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('touch-arc')).toBeVisible();
  await expect(page.getByTestId('touch-grid')).toHaveCount(0);
  const r = await page.evaluate(() => {
    const arc = document.querySelector('[data-testid=touch-arc]')!;
    const b = arc.getBoundingClientRect();
    const buttons = [...arc.querySelectorAll('button')].map((e) => e.getBoundingClientRect());
    // o disco em volta do polegar (centro no botão 1) não deixa passar toque para o mapa
    const main = buttons.reduce((a, c) => (c.width > a.width ? c : a));
    const cx = main.x + main.width / 2;
    const cy = main.y + main.height / 2;
    let leaks = 0;
    for (let y = b.top; y < b.bottom - 1; y += 4)
      for (let x = b.left; x < b.right - 1; x += 4)
        if (Math.hypot(x - cx, y - cy) < 150 && document.elementFromPoint(x, y)?.closest('[data-testid=map-input]')) leaks++;
    return {
      n: buttons.length,
      min: Math.min(...buttons.map((c) => c.width)),
      inside: buttons.every((c) => c.right <= innerWidth && c.bottom <= innerHeight && c.left > innerWidth * 0.4),
      leaks,
    };
  });
  expect(r).toEqual({ n: 9, min: expect.any(Number), inside: true, leaks: 0 });
  expect(r.min).toBeGreaterThanOrEqual(44);
  await page.reload();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('rpgzones:prefs')!).hotbarLayout)).toBe('arc');
});
