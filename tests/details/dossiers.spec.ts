import type { PortalSearchPayload } from '../../apps/portal/src/lib/search-index.ts';
import { applicationPeriod } from '../../apps/portal/src/lib/funding.ts';
import { rankEntries } from '../../apps/portal/src/lib/search-ranking.ts';
import { expect, test, type Locator } from '@playwright/test';
import { loadNormMeta } from '../../packages/shared/src/lib/norms/loader.ts';
import { loadAllVerkuendungen } from '../../packages/shared/src/lib/norms/publications.ts';
import { loadTopics } from '../../packages/shared/src/lib/portal/norm-portal-content.ts';
import { formatTopicStatus } from '../../packages/shared/src/lib/portal/presentation.ts';
import { siteUrls } from '../../packages/shared/src/config/site-routing.ts';
import { editorialReferenceDate } from '../helpers/law-runtime.ts';
import { prepareFunctionalPage } from '../helpers/browser.ts';

test('Themenverzeichnis, Dossiers und aktuelle Vorhaben sind vollständig und richtig beschriftet', async ({ page }) => {
  await page.goto('/themen/');
  const topics = await loadTopics();
  expect(topics.length).toBeGreaterThan(0);
  const referenceDate = editorialReferenceDate();
  const linksIn = (id: string) => page.locator(`#${id} .topic-reference > a`).evaluateAll((items) =>
    items.map((item) => new URL((item as HTMLAnchorElement).href).pathname).sort());
  const paths = (entries: typeof topics) => entries.map((topic) => `/themen/${topic.slug}/`).sort();
  expect(await linksIn('schwerpunkte')).toEqual(paths(topics.filter((topic) => topic.pageType === 'dossier')));
  expect(await linksIn('aktuell')).toEqual(paths(topics.filter((topic) => topic.highlightFrom && topic.highlightFrom <= referenceDate
    && (!topic.highlightUntil || topic.highlightUntil >= referenceDate))));
  await expect(page.locator('#alle-themen .topic-card')).toHaveCount(topics.length);
  for (const topic of topics) {
    const card = page.locator(`#thema-${topic.slug}`);
    await expect(card.getByRole('heading').getByRole('link')).toHaveAttribute('href', `/themen/${topic.slug}/`);
    await expect(card.getByText(`Stand des Vorhabens · ${formatTopicStatus(topic.status)}`, { exact: true })).toBeVisible();
  }
});

test('Förderprogramme führen vom Einstieg zu Bedingungen, Richtlinien und Originalen', async ({ page }) => {
  await prepareFunctionalPage(page);
  const publications = await loadAllVerkuendungen();
  let checked = 0;
  for (const topic of await loadTopics()) {
    const module = topic.modules.find((entry) => entry.type === 'funding');
    if (!module) continue;
    await page.goto('/themen/' + topic.slug + '/');
    const section = page.locator('#' + module.id);
    await page.locator('main a[href="#' + module.id + '"]:visible').first().click();
    await expect(section.getByRole('heading', { level: 2 })).toBeInViewport();
    const cards = section.getByRole('article');
    await expect(cards).toHaveCount(module.items.length);
    const overview = page.locator('.overview');
    const briefing = page.locator('#ueberblick');
    await expect(briefing.locator('#chronologie')).toHaveCount(1);
    await expect(briefing.locator('.topic-briefing__updated time')).toHaveAttribute('datetime', await overview.locator('time').getAttribute('datetime') ?? '');
    const payload: PortalSearchPayload = await (await page.request.get(new URL('/search-index.json', page.url()).href)).json();
    const indexed = payload.entries.find((entry) => entry.url === new URL(page.url()).pathname);
    for (const anchor of [module.id, 'vereinbarung']) {
      const excerpt = indexed?.targets?.find((target) => target.anchor === anchor)?.excerpt;
      expect(excerpt).toBeTruthy();
      await expect(page.locator('#faq')).toContainText(excerpt!);
      expect(indexed?.text).toContain(excerpt);
    }
    await page.evaluate(() => document.fonts.ready);
    // Die erste sichtbare Kante kann mitten im sanften Bildlauf liegen.
    // Den nächsten Fokus erst setzen, wenn der Browser den Sprung beendet hat.
    const inView = async (locator: Locator) => {
      await expect(locator).toBeInViewport();
      await locator.evaluate(async element => {
        let top = element.getBoundingClientRect().top;
        for (let stable = 0; stable < 3;) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const next = element.getBoundingClientRect().top;
          stable = next === top ? stable + 1 : 0;
          top = next;
        }
      });
      await expect(locator).toBeInViewport({ ratio: 1 });
    };
    const follow = async (link: Locator, target: Locator) => {
      await link.focus();
      await inView(link);
      await page.keyboard.press('Enter');
      await expect(target).toBeFocused();
      await inView(target);
      await expect(target).toBeFocused();
      expect(await target.evaluate((node) => {
        const { top, bottom, left, width } = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        const ring = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
        return top >= ring && bottom + ring <= innerHeight &&
          [top + 1, bottom - 1].every(y => node.contains(document.elementFromPoint(left + width / 2, y)));
      })).toBe(true);
    };

    for (const [i, programme] of module.items.entries()) {
      const card = cards.nth(i);
      await expect(card).toContainText(programme.eligibility);
      await expect(card.getByRole('link').filter({ hasText: 'Richtlinie in OstRecht' })).toHaveAttribute('href',
        new URL('/norm/' + programme.normSlug + '/', siteUrls.law).href);
      const issue = publications.find(({ entries }) => entries.some((entry) => entry.normSlug === programme.normSlug));
      expect(issue?.pdf).toBeTruthy();
      await expect(card.getByRole('link', { name: /Original-PDF/u })).toHaveAttribute('href', new URL(issue!.pdf!, siteUrls.law).href);
      const anchor = '#programm-' + programme.normSlug;
      const { effectiveDate, expiryDate } = await loadNormMeta(programme.normSlug);
      const { year } = applicationPeriod(programme, { effectiveDate: effectiveDate!, expiryDate: expiryDate! }, editorialReferenceDate());
      const [hit] = rankEntries(payload.entries, [], programme.shortLabel + ' ' + year);
      expect(hit?.entry.url).toBe(indexed!.url + anchor);
      const heading = card.locator('h3' + anchor);
      await expect(heading).toHaveAttribute('tabindex', '-1');
      for (const parent of [overview, section]) {
        const jump = parent.getByRole('link', { name: programme.shortLabel, exact: true });
        await expect(jump).toHaveAttribute('href', anchor);
      }
      const steps = card.locator('.steps a');
      const targets = ['voraussetzungen', 'umfang', 'antrag'].map(name => anchor + '-' + name);
      expect(await steps.evaluateAll(links => links.map(link => link.getAttribute('href')))).toEqual(targets);
      for (const id of targets) await expect(card.locator('h4' + id)).toHaveAttribute('tabindex', '-1');
      await expect(card.locator('.programme-status')).toBeVisible();

      // Die Zuordnungen gelten für alle Angebote. Den echten Tastaturweg einmal vollständig gehen.
      if (checked++ > 0) continue;
      await follow(overview.getByRole('link', { name: programme.shortLabel, exact: true }), heading);
      await page.reload();
      await expect(heading).toBeFocused();
      await inView(heading);
      await page.keyboard.press('Tab');
      await expect(steps.first()).toBeFocused();
      for (const [index, id] of targets.entries()) await follow(steps.nth(index), card.locator(id));
      const details = section.locator('.offer').nth(i).locator('details').first();
      await details.locator('summary').focus();
      await inView(details.locator('summary'));
      await details.locator('summary').press('Enter');
      await expect(details).toHaveJSProperty('open', true);
      await expect(details.locator('p').first()).toHaveText(programme.details[0].paragraphs[0]);
      await details.locator('summary').press('Space');
      await expect(details).toHaveJSProperty('open', false);
    }
    const issues = page.locator('[aria-labelledby="verkuendungen-title"]');
    const older = issues.locator('details');
    if (await older.count()) {
      await older.locator('summary').press('Enter');
      await expect(older.getByRole('link').first()).toBeVisible();
    }
    const hrefs = await issues.locator('a').evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const href of hrefs) {
      expect(new URL(href).origin).toBe(new URL(siteUrls.law).origin);
      expect(new URL(href).pathname).toMatch(/^\/verkuendungen\/[^/]+\/$/u);
    }

    // In einer Spalte ist die Chronologie ein eigener Leseabschnitt im Überblick.
    await page.setViewportSize({ width: 390, height: 844 });
    await briefing.evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
    const contents = page.getByRole('navigation', { name: 'In diesem Dossier' });
    const active = contents.locator('a[aria-current="location"]');
    await expect(active).toHaveAttribute('href', '#ueberblick');
    await briefing.locator('#chronologie').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
    await expect(active).toHaveAttribute('href', '#chronologie');
    await contents.locator('summary').press('Enter');
    await expect(contents.locator('a[href="#chronologie"]')).toBeVisible();
    await expect(active).toHaveAttribute('href', '#chronologie');
  }
  expect(checked).toBeGreaterThan(0);
});

test('Fachabschnitte verlinken ihre Rechtsgruppen, deren Quellen per Tastatur erreichbar sind', { tag: '@kompatibilitaet' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  const topics = await loadTopics();
  const dossier = topics.find((topic) => topic.modules.some((module) =>
    topic.rechtsgrundlagen.some((entry) => entry.group === module.id && entry.normSlug)))!;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/themen/${dossier.slug}/`);
  const link = page.locator('.topic-module__sources').first();
  const hash = await link.getAttribute('href');
  const group = page.locator(`details${hash}`);
  await link.click();
  await expect(group).toHaveJSProperty('open', true);
  const summary = group.locator('summary');
  await summary.press('Enter');
  await expect(group).toHaveJSProperty('open', false);
  await summary.press('Space');
  await expect(group.getByRole('link').first()).toBeVisible();
  await expect(group.locator('a').first()).toHaveAttribute('href', /^https?:/u);
  const normLinks = await page.locator('.topic-law-group a').evaluateAll((items) => items
    .map((item) => new URL((item as HTMLAnchorElement).href)).filter((url) => url.pathname.startsWith('/norm/'))
    .map((url) => url.pathname).sort());
  expect(normLinks).toEqual(dossier.rechtsgrundlagen.flatMap((entry) => entry.normSlug ? [`/norm/${entry.normSlug}/`] : []).sort());
});

test('Fachanwendungen führen direkt zum sichtbaren Werkzeug oder zur Periodenauswahl', { tag: '@kompatibilitaet' }, async ({ page }) => {
  await prepareFunctionalPage(page);
  const topics = (await loadTopics()).filter((topic) => topic.pageType === 'application');
  expect(topics.length).toBeGreaterThan(0);
  const targets = { budget: '/haushalt/#perioden', territory: '/kreisreform/#bezirk-suche', holdings: '/staatsregierung/beteiligungen/#beteiligungsnavigator' };
  for (const topic of topics) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/themen/${topic.slug}/`);
    await expect(page.locator('.topic-application-background')).toHaveJSProperty('open', false);
    const target = targets[topic.application!];
    await page.locator(`.section-hero a[href="${target}"]`).click();
    await page.waitForLoadState('load');
    await expect(page).toHaveURL(new RegExp(target + '$', 'u'));
    const section = page.locator(target.slice(target.indexOf('#')));
    await expect.poll(() => section.evaluate((element) => {
      const heading = element.querySelector('h2') ?? element;
      const box = heading.getBoundingClientRect();
      return heading.contains(document.elementFromPoint(box.left + 5, box.top + box.height / 2));
    })).toBe(true);
  }
});
