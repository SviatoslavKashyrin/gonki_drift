import { expect, test, type Page } from '@playwright/test';

interface Debug { track: { id: string }; car: { speed: number }; remotes: Map<number, { ready: boolean; x: number; z: number }> }
const game = (p: Page) => p.evaluate(() => {
  const g = (window as unknown as { __game: Debug }).__game;
  return { map: g.track.id, speed: g.car.speed, rivals: [...g.remotes.values()].map(r => ({ ready: r.ready, x: r.x, z: r.z })) };
});

test('громкость меняется в меню и в заезде и запоминается', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Моторы').fill('40');
  await page.getByRole('button', { name: 'Поехали' }).click();
  await expect(page.locator('#hud')).toBeVisible();
  await expect(page.locator('#gameMenu')).toBeHidden();
  await page.keyboard.press('KeyN');
  await expect(page.getByLabel('Моторы')).toHaveValue('40');
  await page.getByLabel('Общая').fill('55');
  await page.getByLabel('Общая').focus();
  await page.screenshot({ path: 'test-results/sound.png' });
  await page.keyboard.press('KeyN'); // закрывается, даже когда выбран ползунок
  await expect(page.locator('#gameMenu')).toBeHidden();

  await page.reload();
  await expect(page.getByLabel('Общая')).toHaveValue('55');
  await expect(page.getByLabel('Моторы')).toHaveValue('40');
  await page.screenshot({ path: 'test-results/menu.png' });
});

test('полный экран, выход в меню и новый заезд на другой карте', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const full = () => page.evaluate(() => !!document.fullscreenElement);
  await page.goto('/');
  await page.locator('#fullMenu').click();
  await expect.poll(full).toBe(true);
  await page.getByRole('button', { name: 'Неоновый город' }).click();
  await page.getByRole('button', { name: 'Поехали' }).click();
  await expect(page.locator('#hud')).toBeVisible();
  expect((await game(page)).map).toBe('neon');
  await page.locator('#menuBtn').click();
  await expect(page.locator('#gameMenu')).toBeVisible();
  await page.screenshot({ path: 'test-results/game-menu.png' });
  await page.getByLabel('Управление').selectOption('normal'); // действует сразу, без нового заезда
  await page.getByLabel('Коробка').selectOption('manual');
  expect(await page.evaluate(() => { const { easy, auto } = (window as unknown as { __game: { car: { easy: boolean; auto: boolean } } }).__game.car; return { easy, auto }; })).toEqual({ easy: false, auto: false });
  await page.getByLabel('Управление').selectOption('easy');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.locator('#gameMenu')).toBeHidden();
  await page.locator('#menuBtn').click();
  await page.locator('#full').click();
  await expect.poll(full).toBe(false);

  await page.getByRole('button', { name: 'Выйти в главное меню' }).click();
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#hud')).toBeHidden();
  await expect(page.getByLabel('Общая')).toBeVisible(); // ползунки вернулись в меню
  expect(new URL(page.url()).search).toBe('');

  await page.getByRole('button', { name: 'Ночной трек' }).click();
  await page.getByRole('button', { name: 'Поехали' }).click();
  await expect(page.locator('#hud')).toBeVisible();
  expect((await game(page)).map).toBe('night');
  await page.keyboard.down('KeyW');
  await expect.poll(async () => (await game(page)).speed, { timeout: 20_000 }).toBeGreaterThan(5);
  await expect(page.locator('#toast')).not.toContainText('потеряна');
  await expect(page.locator('#players li')).toHaveCount(1); // прошлый заезд не оставил призраков
  expect(errors).toEqual([]);
});

test('двое заезжают в комнату и видят, как едет друг', async ({ page, context }) => {
  const errors: string[] = [], friend = await context.newPage();
  for (const p of [page, friend]) {
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  }

  await page.goto('/');
  await page.getByLabel('Имя').fill('Аня');
  await page.getByRole('button', { name: 'Снежный город' }).click();
  await page.getByRole('button', { name: 'Поехали' }).click();
  await expect(page.locator('#hud')).toBeVisible();
  const code = await page.locator('#code').innerText();

  await friend.goto(`/?room=${code}`);
  await expect(friend.locator('#mapBox')).toBeHidden(); // трассу выбрал создатель
  await friend.getByLabel('Имя').fill('Боря');
  await friend.getByRole('button', { name: 'Поехали' }).click();
  await expect(friend.locator('#players')).toContainText('Аня');

  expect((await game(friend)).map).toBe('city');
  await expect.poll(async () => (await game(friend)).rivals[0]?.ready).toBe(true);
  const before = (await game(friend)).rivals[0];
  await page.bringToFront();
  await page.keyboard.down('KeyW');
  await expect.poll(async () => (await game(page)).speed, { timeout: 20_000 }).toBeGreaterThan(5);
  await expect.poll(async () => { const r = (await game(friend)).rivals[0]; return Math.hypot(r.x - before.x, r.z - before.z); }, { timeout: 20_000 }).toBeGreaterThan(3);
  await page.keyboard.up('KeyW');
  await expect(page.locator('#players')).toContainText('Боря');

  await friend.close();
  await expect(page.locator('#players')).not.toContainText('Боря');
  expect(errors).toEqual([]);
});
