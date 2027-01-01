import { expect, test } from '@playwright/test';
import { buildNormOutline } from '../../packages/shared/src/lib/norms/display.ts';
import type { NormBodyBlock } from '../../packages/shared/src/lib/norms/schema.ts';
import { currentDocuments, lawUrl, multiVersionNorm, normSample } from '../helpers/law-runtime.ts';
import { prepareFunctionalPage } from '../helpers/browser.ts';

test.describe('200-Prozent-Zoom', () => {
  test.use({ viewport: { width: 320, height: 360 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });

  test('200-Prozent-Zoom lässt lange Wörter in eingerückten Nummern umbrechen', async ({ page, request }) => {
    const [norm] = await currentDocuments(request, '&type=gesetz');
    await page.goto(lawUrl(norm.currentUrl));
    const body = page.locator('.norm-body').first();
    // Synthetisches Kompositum im Spaltenmaß des tatsächlich geladenen Normtexts.
    const overflow = await body.evaluate(async (element) => {
      await document.fonts.ready;
      element.insertAdjacentHTML('beforeend', `<ol class="norm-amendment-list">
        <li class="norm-amendment-item"><span class="norm-amendment-item__label">1.2</span>
          <div class="norm-amendment-item__content"><span>Testverwaltungszuständigkeitsübertragungsverfahren</span></div>
        </li></ol>`);
      const item = element.lastElementChild!.querySelector('.norm-amendment-item__content')!;
      return item.scrollWidth - item.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test('Normtabellen geben nur belastbare Kopfzellen-Scope-Werte aus', async ({ page, request }) => {
  function hasColumnHeader(blocks: NormBodyBlock[]): boolean {
    return blocks.some(block => (block.type === 'tableHeaderCell' && block.scope === 'col') ||
      (block.children && hasColumnHeader(block.children)));
  }
  const slug = await normSample(request, 'norm-table', '', (version, norm) =>
    hasColumnHeader(version.body) ? norm.meta.slug : undefined);
  expect((await page.goto(lawUrl(`/norm/${slug}/`)))?.status()).toBe(200);
  const headerCells = page.locator('.norm-table th');
  const headerCount = await headerCells.count();
  expect(headerCount).toBeGreaterThan(0);
  await expect(page.locator('.norm-table th[scope="col"]')).toHaveCount(headerCount);
  await expect(page.locator('.norm-table th[scope="row"], .norm-table th[scope="colgroup"], .norm-table th[scope="rowgroup"]')).toHaveCount(0);
});

test('Normtext bietet stabile Anker, Fassungszeitleiste und zugängliche Textwerkzeuge', async ({ page, request }) => {
  const norm = await multiVersionNorm(request, { withUnits: true });
  await page.goto(lawUrl(norm.current.currentUrl));
  const result = await page.evaluate(() => {
    const ids = [...document.querySelectorAll<HTMLElement>('[id]')].map((element) => element.id);
    const outlineAnchors = [...document.querySelectorAll<HTMLAnchorElement>('.norm-outline a')]
      .map((link) => decodeURIComponent(link.hash.slice(1)));
    const missingLabels = [...document.querySelectorAll<HTMLElement>('[aria-labelledby]')]
      .map((element) => element.getAttribute('aria-labelledby') ?? '')
      .filter((id) => id && !document.getElementById(id));
    return {
      duplicateIds: ids.filter((id, index) => ids.indexOf(id) !== index),
      unresolvedOutlineAnchors: outlineAnchors.filter((id) => !document.getElementById(id)),
      missingAnnexSections: [...document.querySelectorAll('.norm-annex > .norm-division[id]')]
        .filter((section) => !outlineAnchors.includes(section.id)).map((section) => section.id),
      missingLabels,
    };
  });
  expect(result).toEqual({ duplicateIds: [], unresolvedOutlineAnchors: [], missingAnnexSections: [], missingLabels: [] });

  // Fassungen dieser Vorschrift stehen als Zeitleiste in der Seitenspalte; die angezeigte Fassung
  // ist markiert, jede andere Fassung verlinkt (Richtung E: Fassungswahl lokal an der Vorschrift).
  const versions = page.locator('[data-visual-section="norm-versions"]');
  await expect(versions).toBeVisible();
  await expect(versions.locator('.norm-timeline__entry--shown .norm-timeline__date')).toHaveAttribute('aria-current', 'page');
  await expect(versions.locator('.norm-timeline__entry--historical a').first()).toHaveAttribute('href', new RegExp(`/norm/${norm.slug}/version/`, 'u'));
  await expect(versions.getByRole('link', { name: 'Fassungen und Änderungen' })).toHaveAttribute('href', `/norm/${norm.slug}/history/`);

  const firstUnit = page.locator('.norm-unit[data-norm-unit]').first();
  await expect(firstUnit).toHaveAttribute('id', /^paragraph-|^artikel-/u);
  const semanticId = await firstUnit.getAttribute('id');
  expect(semanticId).toBeTruthy();
  await expect(firstUnit.locator('.legacy-anchor')).toHaveAttribute('id', /^block-/u);
  // Die Überschrift der Einheit ist eine echte Überschrift; der Text bleibt ein durchgehendes
  // Dokument ohne Ein- oder Ausklappfunktion.
  await expect(firstUnit.locator('.norm-unit__head [id]').first()).toHaveAttribute('id', `${semanticId}-heading`);
  await expect(page.locator('[data-unit-toggle], [data-norm-toggle-all]')).toHaveCount(0);
  await expect(page.locator(`#${semanticId}-inhalt`)).toBeVisible();

  await page.evaluate(() => {
    const testWindow = window as Window & { __printCalls?: number };
    testWindow.__printCalls = 0;
    window.print = () => {
      testWindow.__printCalls = (testWindow.__printCalls ?? 0) + 1;
    };
  });
  await page.getByRole('navigation', { name: 'Werkzeuge zur Vorschrift' }).getByRole('button', { name: 'Drucken', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __printCalls?: number }).__printCalls)).toBe(1);

  // Werkzeuge je Einheit: „Link“ kopiert die Adresse der Stelle, „Drucken“ druckt nur diese Einheit.
  const unitTools = firstUnit.locator('.norm-unit__tools');
  await expect(unitTools.getByRole('link', { name: 'Link' })).toHaveAttribute('href', `#${semanticId}`);
  await unitTools.getByRole('button', { name: 'Drucken' }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __printCalls?: number }).__printCalls)).toBe(2);
  await expect(page.locator('body')).not.toHaveClass(/print-single-norm-unit/u);
  await expect(page.locator('.norm-aside__source').getByRole('heading', { name: 'Amtliche Quelle' })).toBeVisible();
});

test('Seitenanfang bleibt vor und nach der Datenschutzwahl per Tastatur erreichbar', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lawUrl((await multiVersionNorm(request)).current.currentUrl));
  await page.locator('.norm-document').evaluate((element) => { (element as HTMLElement).style.minHeight = '6000px'; });
  const button = page.getByRole('button', { name: 'Zum Seitenanfang', exact: true });
  const scrollToText = () => page.evaluate(() => window.scrollTo({ top: 3 * innerHeight, behavior: 'instant' }));
  await scrollToText();
  await expect(button).toBeVisible();
  const consent = page.locator('[data-analytics-consent-reject]');
  await consent.scrollIntoViewIfNeeded();
  await expect(button).toBeHidden();
  await consent.click();
  await scrollToText();
  await expect(button).toBeVisible();
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.law-wordmark')).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test('Smartes Amtsband und Seitenanfang reagieren ruhig auf Scrollen und Bedienung', async ({ page, request }) => {
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(lawUrl((await multiVersionNorm(request, { withUnits: true })).current.currentUrl));
  // Verlässlicher Scrollraum unabhängig von der Länge des jeweils verwendeten Testkorpus.
  await page.locator('.norm-document').evaluate((element) => { (element as HTMLElement).style.minHeight = '6000px'; });
  const header = page.locator('.law-header');
  const top = page.getByRole('button', { name: 'Zum Seitenanfang', exact: true });
  const scroll = async (y: number) => { await page.evaluate((position) => window.scrollTo({ top: position, behavior: 'instant' }), y); };
  const outline = page.locator('.norm-outline--desktop');
  const outlineReachable = () => outline.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return rect.top >= -1 && rect.top < innerHeight &&
      element.contains(document.elementFromPoint(rect.left + 5, rect.top + 5));
  });
  // „Zum Seitenanfang“ erscheint erst nach zwei Bildschirmhöhen (auf allen Breiten).
  const threshold = await page.evaluate(() => 2 * window.innerHeight);
  const far = threshold + 100;
  await expect(header).toHaveClass(/is-scroll-visible/u);
  await expect(top).toBeHidden();
  await scroll(threshold - 200);
  await expect(header).toHaveClass(/is-scroll-hidden/u);
  await expect(top).toBeHidden();
  await scroll(far);
  await expect(header).toHaveClass(/is-scroll-hidden/u);
  await expect(top).toBeVisible();
  await expect.poll(outlineReachable).toBe(true);
  await scroll(far - 4);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(header).toHaveClass(/is-scroll-hidden/u);
  await scroll(far - 60);
  await expect(header).toHaveClass(/is-scroll-visible/u);
  await expect.poll(outlineReachable).toBe(true);
  await scroll(far + 200);
  await expect(header).toHaveClass(/is-scroll-hidden/u);
  await page.locator('#law-header-search').focus();
  await expect(header).toHaveClass(/is-scroll-visible/u);
  await scroll(far + 500);
  await expect(header).toHaveClass(/is-scroll-visible/u);
  await page.locator('#law-header-search').evaluate((element) => (element as HTMLElement).blur());
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileNavigation = page.locator('.law-mobile-nav');
  await mobileNavigation.locator('summary').click();
  await expect(mobileNavigation.locator('.law-mobile-nav__panel')).toBeVisible();
  await expect(mobileNavigation.getByRole('link', { name: 'Rechtssuche', exact: true })).toBeVisible();
  await expect(page.locator('.law-footer').getByRole('navigation', { name: 'Service' }).getByRole('link')).not.toHaveCount(0);
  await expect(mobileNavigation.getByRole('link', { name: 'Gesetze', exact: true })).toBeVisible();
  await expect(page.locator('.law-footer').getByRole('navigation', { name: 'Recherchieren' }).getByRole('link', { name: 'Förderrichtlinien' })).toHaveCount(1);
  await scroll(far + 700);
  await expect(header).toHaveClass(/is-scroll-visible/u);
  await expect(top).toBeHidden();
  await page.locator('.law-mobile-nav summary').click();
  await page.locator('.law-mobile-nav summary').evaluate((element) => (element as HTMLElement).blur());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await scroll(far + 1000);
  await expect(header).toHaveClass(/is-scroll-hidden/u);
  expect(await header.evaluate((element) => getComputedStyle(element).transitionDuration)).toBe('0s');
  await expect(top).toBeVisible();
  await expect(top).toBeInViewport();
  // Keine schwebende Schaltfläche über einer erreichbaren Aktion.
  await top.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const action = document.createElement('button');
    action.id = 'test-control';
    action.textContent = 'Öffnen';
    action.addEventListener('click', () => { action.dataset.activated = 'true'; });
    Object.assign(action.style, {
      position: 'fixed', top: rect.top + 'px', left: rect.left + 'px', width: rect.width + 'px', height: rect.height + 'px',
    });
    document.body.append(action);
    window.dispatchEvent(new Event('resize'));
  });
  // In einem dichten Verzeichnis können alle Ausweichplätze belegt sein.
  // Entscheidend ist, dass die Aktion tatsächlich erreichbar bleibt.
  await page.locator('#test-control').click();
  await expect(page.locator('#test-control')).toHaveAttribute('data-activated', 'true');
  await page.locator('#test-control').evaluate((action) => {
    action.remove();
    window.dispatchEvent(new Event('resize'));
  });
  await expect(top).toBeInViewport();
  await page.evaluate(() => history.replaceState(null, '', `#${document.querySelector('.norm-unit[id]')!.id}`));
  const url = page.url();
  await top.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(header).toHaveClass(/is-scroll-visible/u);
  await expect(top).toBeHidden();
  expect(page.url()).toBe(url);
  await expect(page.locator('.law-wordmark')).toBeFocused();
  // Am Footer werden dessen eigene Links nicht von einem schwebenden Werkzeug überdeckt.
  await page.locator('.law-wordmark').evaluate((element) => (element as HTMLElement).blur());
  await page.locator('.law-footer').scrollIntoViewIfNeeded();
  await expect(top).toBeHidden();
});

test('Zum Seitenanfang hält auch die lange Inhaltsübersicht am Anfang', async ({ page, request }) => {
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(lawUrl((await multiVersionNorm(request)).current.currentUrl));
  // Auch das kurze Fixture (eine Einheit) überläuft so seinen Container.
  await page.addStyleTag({ content: '.norm-outline__list a { min-height: 120vh; }' });
  await page.locator('.norm-document').evaluate((element) => { (element as HTMLElement).style.paddingBottom = '5000px'; });
  const outline = page.locator('.norm-outline--desktop');
  expect(await outline.evaluate((element) => element.scrollHeight > element.clientHeight), 'die Übersicht rollt in ihrem Container').toBe(true);
  // Ans Ende des Textes, den Fuß noch knapp außerhalb des Bildes (dort verbirgt sich der Knopf).
  await page.evaluate(() => window.scrollTo({ top: document.querySelector('.law-footer')!.getBoundingClientRect().top + window.scrollY - window.innerHeight - 40, behavior: 'instant' }));
  const top = page.getByRole('button', { name: 'Zum Seitenanfang', exact: true });
  await expect(top).toBeVisible();
  await top.click();
  await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 8000 }).toBe(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-law-scroll-to-top'))).toBe(false);
  // Nach der Fahrt zeigt die Übersicht den ersten Eintrag (sein Anfang liegt im Container) und
  // hebt die am Seitenanfang gelesene Einheit hervor – die erste, weil keine oberhalb der
  // Leselinie beginnt.
  const firstLink = page.locator('.norm-outline--desktop a[data-outline-link]').first();
  await expect.poll(() => firstLink.evaluate((element) => {
    const frame = element.closest('.norm-outline--desktop')!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.top >= frame.top - 1 && box.top < frame.bottom;
  })).toBe(true);
  await expect(firstLink).toHaveAttribute('aria-current', 'location');
});

test('Tiefe Normanker bleiben unter dem gemessenen Amtsband erreichbar', async ({ page, request }) => {
  await prepareFunctionalPage(page);
  const norm = await multiVersionNorm(request, { withUnits: true });
  await page.goto(lawUrl(norm.current.currentUrl));
  const unit = page.locator('.norm-unit[id]').last();
  const id = await unit.getAttribute('id');
  expect(id).toBeTruthy();
  for (const width of [1440, 960, 698, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(lawUrl(norm.current.currentUrl + '#' + id));
    const heading = unit.locator('.norm-unit__head');
    await expect(heading).toBeInViewport();
    await expect.poll(() => heading.evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.left + 5, box.top + 5));
    })).toBe(true);
    await page.goBack();
  }
});

test('die Inhaltsübersicht gliedert lange Vorschriften in Aufklappgruppen', { tag: '@bestand' }, async ({ page, request }) => {
  const { slug, anchor } = await normSample(request, 'ostdeutsch-original', '&type=gesetz', (version, norm) => {
    const group = buildNormOutline(version.body).find(entry => entry.children.some(child => /^(§|Art)/u.test(child.label ?? '')));
    if (group) return { slug: norm.meta.slug, anchor: group.anchor };
  });
  expect((await page.goto(lawUrl(`/norm/${slug}/`)))?.status()).toBe(200);
  const groups = page.locator('.norm-outline--desktop [data-outline-group]');
  const selected = groups.locator(`a[data-outline-link="${anchor}"]`);
  expect(await selected.count(), `Gliederungsgruppe für ${slug}#${anchor}`).toBe(1);
  // Die erste Gruppe steht offen, die Summary nennt Bezeichnung und Normspanne.
  await expect(groups.first()).toHaveAttribute('open', /.*/u);
  await expect(groups.first().locator(':scope > summary')).toContainText(/§§?|Art\./u);
  const closed = page.locator('.norm-outline--desktop [data-outline-group]:not([open])');
  if (await closed.count() > 0) {
    // Eine geschlossene Gruppe öffnet sich, sobald ihr Eintrag gelesen wird.
    const target = await closed.first().locator('a[data-outline-link]').last().getAttribute('data-outline-link');
    // An die Oberkante des Lesefensters (12 % der Höhe) scrollen: die vorige Einheit liegt dann
    // oberhalb, die Zieleinheit ist die oberste sichtbare.
    await page.evaluate((id) => {
      const top = document.getElementById(id!)?.getBoundingClientRect().top ?? 0;
      window.scrollTo(0, window.scrollY + top - window.innerHeight * 0.12 - 4);
    }, target);
    await expect(page.locator(`.norm-outline--desktop [data-outline-link="${target}"]`)).toHaveAttribute('aria-current', 'location');
    await expect(page.locator(`.norm-outline--desktop [data-outline-link="${target}"]`).locator('xpath=ancestor::details[1]')).toHaveAttribute('open', /.*/u);
  }
  // Der Filter öffnet Gruppen mit Treffern und blendet Gruppen ohne Treffer aus.
  // Nach der letzten Gruppe können noch einzelne Vorschriften oder Anlagen folgen.
  const lastLink = groups.locator('a[data-outline-link]').last();
  const word = ((await lastLink.textContent()) ?? '').trim().split(/\s+/u).at(-1) ?? '';
  await page.locator('.norm-outline--desktop [data-outline-search]').fill(word);
  await expect(lastLink).toBeVisible();
  await expect(lastLink.locator('xpath=ancestor::details[1]')).toHaveAttribute('open', /.*/u);
});

test('der verdichtete Normkopf begleitet das Lesen auf dem Smartphone', async ({ page, request }) => {
  await prepareFunctionalPage(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lawUrl((await multiVersionNorm(request, { withUnits: true })).current.currentUrl));
  const miniHead = page.locator('[data-norm-mini-head]');
  await expect(miniHead).toBeHidden();
  // Zusätzlicher Raum hinter dem Text erlaubt auch beim kurzen Fixture eine freie Leseposition.
  await page.locator('.norm-document').evaluate((element) => { (element as HTMLElement).style.paddingBottom = '2000px'; });
  const unit = page.locator('[data-norm-unit][id]').last();
  const label = await unit.getAttribute('data-unit-label');
  await unit.evaluate((element) => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - window.innerHeight * 0.12 - 4, behavior: 'instant' }));
  await expect(miniHead).toBeVisible();
  await expect(miniHead.locator('[data-mini-unit]')).toHaveText(label!);
  const box = await miniHead.boundingBox();
  expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44);
  // „Inhalt“ öffnet das vorhandene Seitenblatt.
  await miniHead.getByRole('link', { name: 'Inhalt' }).click();
  await expect(page.locator('dialog.r-sheet--outline[open]')).toBeVisible();
  await expect(miniHead).toBeHidden();
  await page.locator('dialog.r-sheet--outline [data-sheet-close]').click();
  // Zurück am Seitenanfang verschwindet die Zeile; ab 48 rem gibt es sie nicht.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(miniHead).toBeHidden();
  await page.setViewportSize({ width: 1024, height: 900 });
  await unit.evaluate((element) => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - 100, behavior: 'instant' }));
  await expect(miniHead).toBeHidden();
});
