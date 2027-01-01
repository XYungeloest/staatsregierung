import { expect, type Locator, type Page } from '@playwright/test';
import { currentNormOfOrigin, lawUrl } from './helpers/law-runtime.ts';
import { siteTest, prepareFunctionalPage } from './helpers/browser.ts';

for (const fallback of [false, true]) {
  siteTest(['portal'])(`Einstieg bei 320 Pixeln mit ${fallback ? 'Ersatzschrift' : 'Webschrift'} lässt die ganze Suche frei`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 660 });
    if (fallback) await page.route(/\.woff2?(?:\?|$)/u, (route) => route.abort());
    await page.goto('/');
    // Erst messen. Auch focus() oder click() würden die Seite zur Suche scrollen.
    const controls = await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return ['#home-portal-search', '.home-hero-search__control button'].map((selector) => {
        const element = document.querySelector(selector)!;
        const { top, bottom, left, right } = element.getBoundingClientRect();
        const free = [left + 6, right - 6].every((x) =>
          [top + 6, bottom - 6].every((y) => element.contains(document.elementFromPoint(x, y))));
        return { selector, top, bottom, left, right, free, scrollY, height: visualViewport?.height ?? innerHeight };
      });
    });
    for (const rect of controls) {
      expect(rect, rect.selector).toMatchObject({ scrollY: 0, free: true });
      expect(Math.min(rect.top, rect.left)).toBeGreaterThanOrEqual(0);
      expect(rect.bottom).toBeLessThanOrEqual(rect.height);
      expect(rect.right).toBeLessThanOrEqual(320);
    }
    const input = page.locator('#home-portal-search');
    await input.click();
    await expect(input).toBeFocused();
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await expect(page.locator('.home-hero__credit')).toBeVisible();
    await input.click();
    await expect(page.locator('.home-hero-search__control button')).toBeEnabled();
    expect(await page.evaluate(() => {
      const field = document.querySelector('.home-hero-search__control')!.getBoundingClientRect();
      const credit = document.querySelector('.home-hero__credit')!.getBoundingClientRect();
      return field.bottom <= credit.top && document.documentElement.scrollWidth <= innerWidth;
    })).toBe(true);
  });
}

// Eine breite Tabelle darf in ihrem benannten Bereich scrollen, aber nie die ganze Seite.
async function expectPageFits(page: Page) {
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready;
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  expect(overflow, page.url()).toBeLessThanOrEqual(1);
}

// Keine Aktion am Ziel auslösen. Selbst focus() könnte den Fehler wegscrollen.
async function expectReachable(target: Locator) {
  await expect.poll(() => target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth
      && element.contains(document.elementFromPoint(x, rect.top + rect.height / 2));
  })).toBe(true);
}

siteTest(['portal'])('Tabellensprung und Blättern bleiben ohne horizontales Scrollen der Seite bedienbar', async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/kreisreform/');
  await page.locator('a[href="#tabellen"]:visible').first().click();
  await expectReachable(page.locator('#tabellen h2').first());
  await expectPageFits(page);
  for (const table of await page.locator('#tabellen table').all()) {
    const scrollable = await table.evaluate((element) => {
      const area = element.parentElement!;
      return area.scrollWidth <= area.clientWidth || (
        area.tabIndex === 0 && ['auto', 'scroll'].includes(getComputedStyle(area).overflowX)
      );
    });
    expect(scrollable).toBe(true);
  }
  const first = page.locator('[data-kreisreform-table-body] tr').first();
  const previous = await first.innerText();
  await page.locator('[data-pagination="kreise"] [data-page-action="next"]').click();
  await expect(first).not.toHaveText(previous, { useInnerText: true });
  await expectPageFits(page);
});

siteTest(['law'])('Norm und Suche bleiben am schmalen und mittleren Bildschirm erreichbar', async ({ page, request }) => {
  const norm = await currentNormOfOrigin(request, 'inherited-amended');
  await prepareFunctionalPage(page);
  for (const width of [360, 1152]) {
    await page.setViewportSize({ width, height: 844 });
    for (const route of [norm.currentUrl, '/suche/']) {
      await page.goto(lawUrl(route));
      await expect(page.locator('main h1').first()).toBeVisible();
      await expectPageFits(page);
    }
  }
});

siteTest(['law'])('Lesespalte und Fassungen folgen Fenster- und Schriftwechseln', async ({ page, request }) => {
  const norm = await currentNormOfOrigin(request, 'inherited-amended');
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 767, height: 1024 });
  await page.goto(lawUrl(norm.currentUrl));
  const versions = page.locator('[data-versions-details]');
  const summary = versions.locator('summary');
  const font = (size: string) => page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
  await font('200%');
  await expectPageFits(page);
  await expect(versions).toHaveCount(1);
  await summary.press('Enter');
  for (const width of [768, 767, 1279, 1280, 1279]) {
    await page.setViewportSize({ width, height: 1024 });
    // Auch bei passender Seitenbreite kann Text hinter der Seitenspalte verschwinden.
    await expect.poll(() => page.locator('.norm-body').evaluate(body => {
      const box = body.getBoundingClientRect();
      const versions = document.querySelector('.norm-aside__versions')!.getBoundingClientRect();
      const aside = document.querySelector('.norm-aside')!.getBoundingClientRect();
      const range = document.createRange();
      return versions.bottom <= box.top && box.bottom <= aside.top &&
        ['.norm-unit__heading', '.norm-text'].every(selector => {
          range.selectNodeContents(body.querySelector(selector)!);
          const lines = [...range.getClientRects()];
          return lines.length > 0 && lines.every(r => r.left >= box.left - 1 && r.right <= box.right + 1);
        });
    })).toBe(true);
    await expect(summary).toBeFocused();
    await expect(versions).toHaveJSProperty('open', true);
  }
  await page.setViewportSize({ width: 768, height: 1024 });
  await summary.press('Enter');
  await font('100%');
  await expect(page.locator('.norm-aside [data-versions-details]')).toHaveJSProperty('open', true);
  await font('200%');
  await expect(summary).toBeVisible();
  await expect(versions).toHaveJSProperty('open', false);
  await expect(summary).toBeFocused();
});

siteTest(['law'])('Zweizeilige Kopiermeldung und manueller Wert verschieben das Vollzitat nicht', async ({ page, request }) => {
  const norm = await currentNormOfOrigin(request, 'inherited-amended');
  await prepareFunctionalPage(page);
  // Die breite Leseseite hat bei doppelter Schrift jetzt Platz für eine Zeile.
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(lawUrl(norm.currentUrl));
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '225%';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (value: string) => { document.documentElement.dataset.copied = value; },
    } });
  });
  await expectPageFits(page);
  const copy = page.locator('[data-cite-link]');
  const message = page.locator('[data-norm-cite] [data-copy-feedback]');
  const position = () => page.locator('.norm-aside__citation').evaluate(block => block.getBoundingClientRect().top + scrollY);
  await copy.focus();
  // Der Fokussprung aktualisiert die gelesene Einheit im Zitat über den IntersectionObserver.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const before = await position();
  await copy.press('Enter');
  await expect(message).toHaveAttribute('data-copy-state', 'success');
  expect(await message.evaluate(element => {
    const text = document.createRange();
    text.selectNodeContents(element);
    return text.getClientRects().length;
  })).toBe(2);
  expect(Math.abs(await position() - before)).toBeLessThanOrEqual(1);
  const value = await page.evaluate(() => document.documentElement.dataset.copied!);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await copy.press('Enter');
  const manual = message.locator('input[readonly]');
  await expect(manual).toHaveValue(value);
  expect(Math.abs(await position() - before)).toBeLessThanOrEqual(1);
  await manual.press('Escape');
  await expect(copy).toBeFocused();
  await expect(message).toBeEmpty();
  expect(Math.abs(await position() - before)).toBeLessThanOrEqual(1);
});

siteTest(['law'])('Amtsband hält die Navigation bei vergrößerter Schrift erreichbar', async ({ page }) => {
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(lawUrl('/'));
  await page.evaluate(() => document.fonts.ready);
  const mark = await page.locator('.law-wordmark').boundingBox();
  const nav = await page.locator('.law-main-nav').boundingBox();
  expect(nav!.y).toBeLessThan(mark!.y + mark!.height);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect(page.locator('.law-mobile-nav summary')).toBeVisible();
  await expectPageFits(page);
});

siteTest(['law'])('Schmaler Normkopf hält bei doppelter Schrift auch den manuellen Kopierweg frei', async ({ page, request }) => {
  const norm = await currentNormOfOrigin(request, 'inherited-amended');
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto(lawUrl(norm.currentUrl + 'daten/'));
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('Zugriff verweigert'); } } });
  });
  await expectPageFits(page);
  const position = () => page.locator('.norm-tabs').evaluate(nav => nav.getBoundingClientRect().top + scrollY);
  const before = await position();
  const url = page.url();
  const control = page.locator('.norm-page-header [data-copy-url]');
  await control.press('Enter');
  const input = page.locator('.norm-page-header [data-copy-feedback] input');
  await expect(input).toHaveValue(lawUrl(norm.currentUrl));
  expect(page.url()).toBe(url);
  await expectPageFits(page);
  expect(await position()).toBe(before);
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  expect(await position()).toBe(before);
});
