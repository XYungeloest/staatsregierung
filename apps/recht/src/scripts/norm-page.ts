/**
 * Normansicht: aktuelle Stelle in der Inhaltsübersicht, Filter der Übersicht, Zitat der
 * aktuellen Stelle in der Seitenspalte, mobile Übersicht, Einzeldruck eines Paragraphen.
 * Kopieren von Links und Zitaten übernimmt shell.ts ([data-copy-url], [data-copy-text]).
 */
import './unit-hints.ts';

const outlineLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-outline-link]'));
const cite = document.querySelector<HTMLElement>('[data-norm-cite]');
const citeText = cite?.querySelector<HTMLElement>('[data-cite-text]');
const citeLink = cite?.querySelector<HTMLButtonElement>('[data-cite-link]');
const citeAbbr = cite?.dataset.citeAbbr ?? '';
const citeSuffix = cite?.dataset.citeSuffix ?? '';
const citeLinkDefault = citeLink?.textContent ?? '';
const miniHead = document.querySelector<HTMLElement>('[data-norm-mini-head]');
const miniUnit = miniHead?.querySelector<HTMLElement>('[data-mini-unit]');

/** Öffnet alle Gliederungsgruppen, in denen ein Eintrag liegt (nur geschlossene). */
function openGroupsOf(element: Element): void {
  for (let group = element.closest<HTMLDetailsElement>('[data-outline-group]'); group; group = group.parentElement?.closest<HTMLDetailsElement>('[data-outline-group]') ?? null) {
    if (!group.open) group.open = true;
  }
}

/**
 * Macht den Eintrag innerhalb der haftenden Übersicht sichtbar – nur ihr Container rollt, nie das
 * Fenster (scrollIntoView rollte alle Vorfahren und brach so die Fahrt „Zum Seitenanfang“ ab).
 */
function revealInOutline(link: HTMLElement): void {
  const container = link.closest<HTMLElement>('.norm-outline--desktop');
  if (!container) return;
  const box = link.getBoundingClientRect();
  const frame = container.getBoundingClientRect();
  // Ein Eintrag, der höher ist als der Container, zeigt seinen Anfang.
  if (box.top < frame.top || box.height > frame.height) container.scrollTop += box.top - frame.top;
  else if (box.bottom > frame.bottom) container.scrollTop += box.bottom - frame.bottom;
}

const rideAttribute = 'data-law-scroll-to-top';

function setActive(id: string): void {
  for (const link of outlineLinks) {
    if (link.dataset.outlineLink === id) {
      link.setAttribute('aria-current', 'location');
      openGroupsOf(link);
      // Während der Fahrt zum Seitenanfang (shell.ts) bleibt die Übersicht still; am Ende holt
      // sie den dann gelesenen Eintrag nach.
      if (!document.documentElement.hasAttribute(rideAttribute)) revealInOutline(link);
    } else {
      link.removeAttribute('aria-current');
    }
  }
  const unit = document.getElementById(id);
  const label = unit?.matches('[data-norm-unit]') ? unit.dataset.unitLabel : unit?.closest<HTMLElement>('[data-norm-unit]')?.dataset.unitLabel;
  if (citeText) citeText.textContent = label ? `${label} ${citeAbbr}${citeSuffix}` : `${citeAbbr}${citeSuffix}`;
  if (miniUnit) miniUnit.textContent = label ?? '';
  if (citeLink) {
    const unitId = unit?.matches('[data-norm-unit]') ? unit.id : unit?.closest<HTMLElement>('[data-norm-unit]')?.id;
    citeLink.dataset.copyUrl = unitId ?? '';
    citeLink.textContent = label ? `Link zu ${label} kopieren` : citeLinkDefault;
  }
}

const targets = [...new Set(outlineLinks.map((link) => link.dataset.outlineLink).filter(Boolean))]
  .map((id) => document.getElementById(id!))
  .filter((entry): entry is HTMLElement => Boolean(entry));

/**
 * Nach einer programmatischen Fahrt (Seitenanfang) stimmt die Hervorhebung nicht zwingend mit der
 * Leseposition überein: eine schnelle Fahrt lässt Einheiten am Beobachter vorbeiziehen. Deshalb
 * wird die gelesene Einheit aus den tatsächlichen Positionen bestimmt – die letzte, die oberhalb
 * der Leselinie beginnt (12 % der Höhe wie der Beobachter), sonst die erste.
 */
function syncActiveToViewport(): void {
  if (targets.length === 0) return;
  const readingLine = window.innerHeight * 0.12;
  const started = targets.filter((target) => target.getBoundingClientRect().top <= readingLine);
  const active = started.at(-1) ?? targets[0];
  if (active.id) setActive(active.id);
}

document.addEventListener('law:scroll-to-top-end', syncActiveToViewport);

if (targets.length > 0 && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    // Gliederungsabschnitte umschließen ihre Paragraphen und schneiden das Lesefenster daher
    // fast immer: Ein Ziel, das ein anderes sichtbares Ziel enthält, tritt zurück.
    const visible = entries.filter((entry) => entry.isIntersecting);
    const active = visible
      .filter((entry) => !visible.some((other) => other !== entry && entry.target.contains(other.target)))
      .sort((left, right) => left.boundingClientRect.top - right.boundingClientRect.top)[0];
    if (active?.target.id) setActive(active.target.id);
  }, { rootMargin: '-12% 0px -72% 0px' });
  targets.forEach((target) => observer.observe(target));
}

for (const link of outlineLinks) {
  link.addEventListener('click', () => {
    setActive(link.dataset.outlineLink ?? '');
    const sheet = link.closest<HTMLDetailsElement>('[data-outline-sheet]');
    if (sheet) {
      // Der Zielabschnitt muss schon beim Ankersprung wieder fokussierbar sein.
      // Das toggle-Ereignis des Menüblatts kommt erst danach.
      link.closest<HTMLDialogElement>('dialog[open]')?.close();
      sheet.open = false;
    }
  });
}

// Filter der Inhaltsübersicht: blendet Einträge aus, die den Text nicht enthalten; Gruppen mit
// Treffern öffnen sich, Gruppen ohne Treffer verschwinden. Ohne Filter bleibt der Zustand.
for (const input of document.querySelectorAll<HTMLInputElement>('[data-outline-search]')) {
  input.closest<HTMLElement>('.norm-outline__filter')?.removeAttribute('hidden');
  input.addEventListener('input', () => {
    const nav = input.closest('nav');
    const query = input.value.trim().toLocaleLowerCase('de-DE');
    const groups = Array.from(nav?.querySelectorAll<HTMLDetailsElement>('[data-outline-group]') ?? []);
    nav?.querySelectorAll<HTMLLIElement>('.norm-outline__list li').forEach((item) => {
      const own = item.querySelector(':scope > a, :scope > details > summary');
      item.hidden = Boolean(query) && !(own?.textContent ?? '').toLocaleLowerCase('de-DE').includes(query)
        && !Array.from(item.querySelectorAll('li > a')).some((link) => (link.textContent ?? '').toLocaleLowerCase('de-DE').includes(query));
    });
    for (const group of groups) {
      if (!query) continue;
      const hasMatch = Array.from(group.querySelectorAll<HTMLLIElement>('li')).some((item) => !item.hidden);
      const item = group.closest<HTMLLIElement>('li');
      if (item) item.hidden = !hasMatch && !(group.querySelector('summary')?.textContent ?? '').toLocaleLowerCase('de-DE').includes(query);
      if (hasMatch) group.open = true;
    }
  });
}

// Schaltfläche „Inhalt“: öffnet die mobile Übersicht und setzt den Fokus in ihr Filterfeld.
for (const opener of document.querySelectorAll<HTMLAnchorElement>('[data-outline-open]')) {
  opener.addEventListener('click', (event) => {
    const sheet = document.querySelector<HTMLDetailsElement>('[data-outline-sheet]');
    if (!sheet || sheet.offsetParent === null && getComputedStyle(sheet).display === 'none') return;
    event.preventDefault();
    sheet.open = true;
    sheet.scrollIntoView({ block: 'start' });
    sheet.querySelector<HTMLInputElement>('[data-outline-search]')?.focus();
  });
}

// Die Containerabfrage zeigt den verdichteten Kopf nur im einspaltigen Leseraster.
const pageHeader = document.querySelector<HTMLElement>('.norm-page-header');
if (miniHead && pageHeader && 'IntersectionObserver' in window) {
  let hideTimer = 0;
  const showMiniHead = (visible: boolean) => {
    window.clearTimeout(hideTimer);
    if (visible) {
      miniHead.hidden = false;
      requestAnimationFrame(() => miniHead.classList.add('is-visible'));
    } else {
      miniHead.classList.remove('is-visible');
      hideTimer = window.setTimeout(() => { miniHead.hidden = true; }, 200);
    }
  };
  new IntersectionObserver(([entry]) => {
    showMiniHead(!entry.isIntersecting && entry.boundingClientRect.bottom < 0);
  }).observe(pageHeader);
}

// Einzeldruck: nur die gewählte Einheit.
document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLElement>('[data-print-unit]');
  if (!button?.dataset.printUnit) return;
  const target = document.getElementById(button.dataset.printUnit);
  document.body.classList.add('print-single-norm-unit');
  target?.classList.add('print-target');
  window.print();
  document.body.classList.remove('print-single-norm-unit');
  target?.classList.remove('print-target');
});

// Anker der Adresse beim Laden in Übersicht und Zitat übernehmen.
if (window.location.hash) {
  const id = decodeURIComponent(window.location.hash.slice(1));
  if (document.getElementById(id)) setActive(id);
}

// Nur im einspaltigen Raster hat die Aufklappzeile eine Größe. Damit entscheidet CSS
// auch bei reiner Schriftvergrößerung über Position und Bedienung der Fassungsfolge.
const workspace = document.querySelector<HTMLElement>('.norm-workspace');
const timeline = document.querySelector<HTMLElement>('.norm-aside__versions');
const versionsDetails = timeline?.querySelector<HTMLDetailsElement>('[data-versions-details]');
const versionsSummary = versionsDetails?.querySelector('summary');
const aside = timeline?.parentElement;
if (workspace && timeline && aside && versionsDetails && versionsSummary) {
  let compactOpen = false;
  // Bei einem Schriftwechsel kann die Aufklappzeile schon vor dem ResizeObserver
  // ausgeblendet werden. Nur diesen Fokusverlust bis zum Umhängen merken.
  let summaryHiddenOnBlur = false;
  versionsSummary.addEventListener('blur', (event) => {
    summaryHiddenOnBlur = !event.relatedTarget && !versionsSummary.getClientRects().length;
  });
  const positionTimeline = () => {
    const compact = versionsSummary.getClientRects().length > 0;
    const parent = compact ? workspace : aside;
    if (timeline.parentElement === parent) return;
    const active = !compact && summaryHiddenOnBlur && document.activeElement === document.body
      ? versionsSummary : document.activeElement;
    const focused = active instanceof HTMLElement && timeline.contains(active) ? active : null;
    if (!compact) compactOpen = versionsDetails.open;
    versionsDetails.open = !compact || compactOpen;
    parent.prepend(timeline);
    summaryHiddenOnBlur = false;
    // Beim Umhängen geht der Fokus verloren. Ein verdeckter Link bleibt über
    // die Aufklappzeile erreichbar, in der Seitenspalte entfällt diese Zeile.
    if (!focused) return;
    const target = focused === versionsSummary ? timeline.querySelector('a') : focused;
    (versionsDetails.open ? target : versionsSummary)?.focus({ preventScroll: true });
  };
  positionTimeline();
  new ResizeObserver(positionTimeline).observe(versionsSummary);
}

function openTextTarget(): void {
  if (!/-eintrag-\d+$/u.test(location.hash)) return;
  const target = document.getElementById(location.hash.slice(1));
  if (!target) return;
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', openTextTarget);
void document.fonts.ready.then(openTextTarget);

// Änderungsvermerk je Einheit über alle Fassungen: eine Anfrage an /norm/<slug>/betroffen.json
// (Worker-Cache), dann je Einheit die Liste „neu / geändert“ mit Link auf den passenden Vergleich;
// Einheiten ohne Marke gegen die Vorfassung, aber mit früheren Änderungen, erhalten „Verlauf · n“.
// Ohne JavaScript verweist „Verlauf“ auf das Änderungsprotokoll.
import { buildUnitHistory, type AffectedVersionEntry } from '../lib/unit-history.ts';

const documentNode = document.querySelector<HTMLElement>('.norm-document[data-affected-url]');
// Auf schmalen Bildschirmen die geöffnete Einheit unter beide Kopfleisten
// stellen. Wenn die Überschrift zu viel Platz braucht, beginnt der Verlauf
// selbst dort. Der Fokus bleibt auf dem auslösenden Aufklappzeichen.
documentNode?.addEventListener('toggle', (event) => {
  const details = event.target;
  if (!(details instanceof HTMLDetailsElement) || !details.matches('[data-unit-history][open]') || timeline?.parentElement !== workspace) return;
  const head = details.closest<HTMLElement>('.norm-unit__head');
  if (!head) return;
  const header = document.querySelector<HTMLElement>('.law-header');
  const top = (header?.offsetHeight ?? 0) + (miniHead?.offsetHeight ?? 0);
  const target = head.offsetHeight + top < window.innerHeight ? head : details;
  window.scrollBy({ top: target.getBoundingClientRect().top - top, behavior: 'instant' });
}, true);

if (documentNode && 'fetch' in window) {
  const shortDate = (iso: string) => { const [year, month, day] = iso.split('-'); return `${day}.${month}.${year}`; };
  const decorate = (versions: AffectedVersionEntry[]) => {
    const compareBase = documentNode.dataset.compareBase ?? '';
    const historyUrl = documentNode.dataset.historyUrl ?? '';
    for (const unit of documentNode.querySelectorAll<HTMLElement>('[data-norm-unit][id], .norm-annex[id]')) {
      const entries = buildUnitHistory(versions, unit.id);
      if (entries.length === 0) continue;
      const head = unit.querySelector<HTMLElement>(':scope > .norm-unit__head');
      if (!head) continue;
      let details = head.querySelector<HTMLDetailsElement>('[data-unit-history]');
      const marked = Boolean(head.querySelector('.norm-unit__change'));
      if (!details) {
        details = document.createElement('details');
        details.className = 'norm-unit__history';
        details.dataset.unitHistory = unit.id;
        details.innerHTML = `<summary>Verlauf · ${entries.length}</summary><div class="norm-unit__history-body"><a href="${historyUrl}">Änderungsprotokoll der Vorschrift</a></div>`;
        head.querySelector('.norm-unit__tools')?.before(details);
      } else if (!marked) {
        details.querySelector('summary')!.textContent = `Verlauf · ${entries.length}`;
      }
      const body = details.querySelector<HTMLElement>('.norm-unit__history-body')!;
      const list = document.createElement('ol');
      list.className = 'norm-unit__history-list';
      for (const entry of entries) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = `${compareBase}?von=${encodeURIComponent(entry.previousVersionId)}&bis=${encodeURIComponent(entry.versionId)}#vergleich-${unit.id}`;
        link.textContent = `${shortDate(entry.validFrom)} ${entry.amendments.join(' · ') || 'Fassung'}`;
        item.append(`${entry.kind === 'added' ? 'neu' : 'geändert'}: `, link);
        list.append(item);
      }
      body.replaceChildren(list);
    }
  };
  const load = () => fetch(documentNode.dataset.affectedUrl!, { headers: { Accept: 'application/json' } })
    .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
    .then((payload: { versions: AffectedVersionEntry[] }) => decorate(payload.versions))
    .catch(() => { /* ohne Verlauf bleibt der Verweis auf das Protokoll */ });
  // Nach dem Aufbau der Seite, nicht davor: die Liste ist Beiwerk des Textes.
  const schedule = typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback.bind(window) : (callback: () => void) => window.setTimeout(callback, 200);
  schedule(() => { void load(); });
}
