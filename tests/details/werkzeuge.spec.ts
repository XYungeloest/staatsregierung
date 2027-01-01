import { expect, test } from '@playwright/test';
import { lawUrl, multiVersionNorm } from '../helpers/law-runtime.ts';
import { prepareFunctionalPage } from '../helpers/browser.ts';

test('Kopierte Fassungs- und Vergleichslinks behalten ihr genaues Ziel', async ({ page, request }) => {
  await prepareFunctionalPage(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } } });
  });
  const norm = await multiVersionNorm(request);
  await page.goto(lawUrl(norm.historical.url));
  await page.locator('.norm-page-header__tools [data-copy-url]').click();
  await expect(page.locator('html')).toHaveAttribute('data-copied', page.url());
  await page.goto(lawUrl(`/norm/${norm.slug}/vergleich/?von=${norm.historical.versionId}&bis=${norm.current.versionId}`));
  await page.getByRole('button', { name: 'Link zum Vergleich kopieren' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-copied', page.url());
});

test('Mitlaufendes Zitat folgt der gelesenen Normeinheit', async ({ page, request }) => {
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(lawUrl((await multiVersionNorm(request, { withUnits: true })).current.currentUrl));
  // Zusätzlicher Raum hinter dem Text erlaubt auch beim kurzen Fixture eine freie Leseposition.
  await page.locator('.norm-document').evaluate((element) => { (element as HTMLElement).style.paddingBottom = '1000px'; });
  const units = page.locator('[data-norm-unit][id]');
  expect(await units.count()).toBeGreaterThan(0);
  for (const unit of [units.first(), units.last()]) {
    const id = await unit.getAttribute('id');
    const label = await unit.getAttribute('data-unit-label');
    await unit.evaluate((element) => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - window.innerHeight * 0.12 - 4, behavior: 'instant' }));
    await expect(page.locator('[data-cite-text]')).toContainText(label!);
    await expect(page.locator('[data-cite-link]')).toHaveAttribute('data-copy-url', id!);
    if (label) await expect(page.locator('[data-cite-link]')).toHaveText(`Link zu ${label} kopieren`);
  }
});

test('Einzelwerkzeuge erklären ihr Ziel und bestätigen nur den letzten Kopierversuch', { tag: '@kompatibilitaet' }, async ({ page, request, browserName }) => {
  const norm = await multiVersionNorm(request, { withUnits: true });
  await prepareFunctionalPage(page);
  await page.goto(lawUrl(norm.current.currentUrl));
  const tools = page.locator('.norm-unit__tools:has([data-print-unit])').first();
  const link = tools.locator('[data-copy-url]');
  const message = tools.locator('[data-copy-feedback]');
  await link.scrollIntoViewIfNeeded();
  await link.focus();
  // Unter macOS bezieht WebKit mit Wahltaste auch Schaltflächen in die Tabfolge ein.
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  const tip = page.getByRole('tooltip');
  await expect(tip).toContainText('drucken');
  await expect(tools.locator('[data-print-unit]')).toHaveAttribute('aria-describedby', (await tip.getAttribute('id'))!);
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await page.evaluate(() => {
    let calls = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => ++calls === 1 ? new Promise<void>((_, reject) =>
        window.addEventListener('late-denial', () => reject(new Error()), { once: true })) : Promise.resolve(),
    } });
  });
  await link.focus();
  const bounds = await link.boundingBox();
  const url = page.url();
  const target = new URL((await link.getAttribute('href'))!, url).href;
  await link.press('Enter');
  await expect(message).toBeEmpty();
  await link.press('Enter');
  await expect(message).toHaveAttribute('data-copy-state', 'success');
  await page.evaluate(() => window.dispatchEvent(new Event('late-denial')));
  await expect(message).toHaveText(/kopiert/iu);
  await expect(link).toBeFocused();
  expect(await link.boundingBox()).toEqual(bounds);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await link.press('Enter');
  await expect(message).toHaveAttribute('data-copy-state', 'error');
  const manual = message.getByRole('textbox');
  await expect(manual).toHaveValue(target);
  await expect(manual).not.toBeEditable();
  expect(await link.boundingBox()).toEqual(bounds);
  await expect(link).toBeFocused();
  await manual.focus();
  expect(await manual.evaluate((field: HTMLInputElement) => field.value.slice(field.selectionStart!, field.selectionEnd!))).toBe(target);
  await page.keyboard.press('Escape');
  await expect(manual).toHaveCount(0);
  await expect(link).toBeFocused();
  expect(page.url()).toBe(url);
});
