/**
 * Hülle: Drucken über [data-print-page], „/“ fokussiert die Suche, Aufklappmenüs schließen
 * bei Klick außerhalb und mit Escape, Kopieren von Adressen und Zitaten mit Rückmeldung.
 */
document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  if (event.target.closest('[data-print-page]')) window.print();
  for (const menu of document.querySelectorAll<HTMLDetailsElement>('.law-mobile-nav[open]')) {
    if (!menu.contains(event.target)) menu.open = false;
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    for (const menu of document.querySelectorAll<HTMLDetailsElement>('.law-mobile-nav[open]')) {
      menu.open = false;
      menu.querySelector<HTMLElement>('summary')?.focus();
    }
    return;
  }
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)) return;
  const field = document.querySelector<HTMLInputElement>('[data-search-query]') ?? document.querySelector<HTMLInputElement>('#law-header-search');
  if (!field || field.offsetParent === null) return;
  event.preventDefault();
  field.focus();
  field.select();
});

/**
 * Kopieren: [data-copy-text] kopiert den Inhalt von [data-copy-source] oder den eigenen Text,
 * [data-copy-url] die Seitenadresse (ohne Anker, mit optionalem Anker aus data-copy-url).
 * Rückmeldung in [data-copy-feedback] derselben Gruppe ([data-copy-group]) oder direkt daneben.
 */
function feedbackFor(button: HTMLElement): HTMLElement | null {
  const group = button.closest<HTMLElement>('[data-copy-group]');
  return group?.querySelector<HTMLElement>('[data-copy-feedback]') ?? button.parentElement?.querySelector<HTMLElement>('[data-copy-feedback]') ?? null;
}

// Die letzte bewusste Aktion gewinnt, auch wenn die Zwischenablage später antwortet.
let lastFeedback: HTMLElement | null = null;
let copyAttempt = 0;
let clearMessage: number | undefined;
let copyTrigger: HTMLElement | null = null;
function dismissCopy(restoreFocus = false) {
  copyAttempt++;
  window.clearTimeout(clearMessage);
  if (lastFeedback) {
    if (restoreFocus && lastFeedback.contains(document.activeElement)) copyTrigger?.focus();
    lastFeedback.textContent = '';
    delete lastFeedback.dataset.copyState;
    lastFeedback = null;
    copyTrigger = null;
  }
}
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') dismissCopy(true);
});

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

document.addEventListener('click', async (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLElement>('[data-copy-text], [data-copy-url]');
  if (!button) return;
  if (button instanceof HTMLAnchorElement) event.preventDefault();
  dismissCopy();
  const attempt = copyAttempt;
  const feedback = feedbackFor(button);
  let text = '';
  let done = '';
  if (button.hasAttribute('data-copy-url')) {
    const url = new URL(button.dataset.copyHref ?? window.location.href, window.location.href);
    url.search = url.searchParams.size > 0 && button.dataset.copyKeepQuery === 'true' ? url.search : '';
    url.hash = button.dataset.copyUrl ?? '';
    text = url.toString();
    done = button.dataset.copyDone ?? 'Link wurde kopiert.';
  } else {
    const sourceId = button.dataset.copyText;
    const source = sourceId ? document.getElementById(sourceId) : null;
    text = (source?.textContent ?? button.dataset.copyValue ?? '').replace(/\s+/gu, ' ').trim();
    done = button.dataset.copyDone ?? 'Wurde kopiert.';
  }
  const ok = text ? await copy(text) : false;
  if (attempt !== copyAttempt || !feedback || !feedback.isConnected) return;
  lastFeedback = feedback;
  feedback.dataset.copyState = ok ? 'success' : 'error';
  if (ok) {
    feedback.textContent = done;
    clearMessage = window.setTimeout(dismissCopy, 3500);
    return;
  }
  if (!text) {
    feedback.textContent = 'Kein Kopierwert verfügbar.';
    return;
  }

  // Der Link kann von der offenen Adresse abweichen. Den beim Auslösen ermittelten
  // Wert bis zur nächsten Aktion oder Escape auch bei weiterem Scrollen erhalten.
  copyTrigger = button;
  const field = document.createElement('input');
  field.readOnly = true;
  field.value = text;
  field.setAttribute('aria-label', button.hasAttribute('data-copy-url') ? 'Link zum Kopieren' : 'Text zum Kopieren');
  field.addEventListener('focus', () => field.select());
  field.addEventListener('click', () => field.select());
  const hint = document.createElement('span');
  hint.textContent = 'Manuell kopieren';
  if (button.hasAttribute('data-tool-hint')) hint.className = 'visually-hidden';
  feedback.replaceChildren(hint, field);
});

import './sheets.ts';

/** Das Amtsband bleibt im Fluss. Nur seine Transformation folgt der Leserichtung. */
const header = document.querySelector<HTMLElement>('.law-header');
const backToTop = document.querySelector<HTMLButtonElement>('[data-back-to-top]');
if (header && backToTop) {
  const root = document.documentElement;
  const menu = header.querySelector<HTMLDetailsElement>('.law-mobile-nav');
  const consent = document.querySelector<HTMLElement>('.consent-banner');
  const footer = document.querySelector<HTMLElement>('.law-footer');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const hideAfter = 100;
  const directionThreshold = 12;
  let lastY = Math.max(0, window.scrollY);
  let movement = 0;
  let frame = 0;
  const narrow = window.matchMedia('(max-width: 47.99rem)');
  const reader = document.querySelector('.norm-workspace');
  // Auch bei vergrößerter Schrift nur direkt unter dem Knopf nach einer freien Stelle suchen.
  let lift = 0;
  const placeButton = () => {
    if (backToTop.hidden || backToTop === document.activeElement) return;
    let offset = 0;
    let covered = false;
    if (narrow.matches || reader) {
      const rect = backToTop.getBoundingClientRect();
      const bottom = rect.bottom + lift;
      const xs = [rect.left + 1, rect.left + rect.width / 2, rect.right - 1];
      do {
        const y = bottom - offset;
        covered = xs.some((x) => [y - 1, y - rect.height / 2, y - rect.height + 1].some((point) =>
          document.elementsFromPoint(x, point).some((element) => {
            const protectedArea = element.closest(
              'a, button, input, select, textarea, summary, [role="button"], .norm-page-header, [data-copy-state], '
              + '.norm-aside > section, .norm-document :is(p, .norm-unit__head, .norm-division__heading, table)',
            );
            return protectedArea && protectedArea !== backToTop;
          })));
        if (covered) offset += rect.height + 8;
      } while (covered && offset < Math.min(4 * (rect.height + 8), window.innerHeight / 2));
    }
    if (offset !== lift) {
      lift = offset;
      backToTop.style.setProperty('--top-lift', `${lift}px`);
    }
    backToTop.classList.toggle('is-overlapping', covered);
  };

  // Während der Fahrt zum Seitenanfang halten andere Skripte still (die Inhaltsübersicht in
  // norm-page.ts rollt dann nicht mit); das Ende meldet ein Ereignis am Dokument.
  const rideAttribute = 'data-law-scroll-to-top';
  let rideTimer = 0;
  let jumpPending = false;
  const endRide = () => {
    if (!root.hasAttribute(rideAttribute)) return;
    root.removeAttribute(rideAttribute);
    window.clearTimeout(rideTimer);
    document.dispatchEvent(new CustomEvent('law:scroll-to-top-end'));
  };
  const beginRide = () => {
    root.setAttribute(rideAttribute, '');
    window.addEventListener('scrollend', endRide, { once: true });
    rideTimer = window.setTimeout(endRide, 2000);
  };
  // Die Kopfhöhe gilt als Versatz nur, solange das Band sichtbar ist; ausgeblendet steht der
  // Versatz auf 0, damit Inhaltsübersicht und Ankerpolster den gewonnenen Platz nutzen.
  const applyOffset = (visible: boolean) => {
    root.style.setProperty('--law-header-offset', visible ? `${header.offsetHeight}px` : '0px');
  };
  const showHeader = (visible: boolean) => {
    header.classList.toggle('is-scroll-hidden', !visible);
    header.classList.toggle('is-scroll-visible', visible);
    applyOffset(visible);
  };
  const update = () => {
    frame = 0;
    const y = Math.max(0, window.scrollY);
    const delta = y - lastY;
    lastY = y;
    if (root.hasAttribute(rideAttribute) && y === 0) endRide();
    const interacting = header.contains(document.activeElement) || Boolean(menu?.open)
      || Boolean(header.querySelector('[aria-expanded="true"]'));
    if (y <= hideAfter || interacting) {
      showHeader(true);
      movement = 0;
    } else if (jumpPending) {
      // Ein Sprung zu einem Anker ist keine Leserichtung: das Band bleibt, wie es war.
      jumpPending = false;
      movement = 0;
    } else if (delta !== 0) {
      movement = Math.sign(delta) === Math.sign(movement) ? movement + delta : delta;
      if (Math.abs(movement) >= directionThreshold) {
        showHeader(movement < 0);
        movement = 0;
      }
    }
    // Nach einer Datenschutzwahl können zwei Sprünge in einem Frame liegen.
    // Ein früherer Beobachterstand würde den gerade fokussierten Knopf ausblenden.
    const pageEnd = consent && !consent.hidden ? consent : footer;
    const hideButton = y < 2 * window.innerHeight || Boolean(menu?.open)
      || Boolean(document.querySelector('dialog[open]'))
      || Boolean(pageEnd && pageEnd.getBoundingClientRect().top <= window.innerHeight);
    if (backToTop.hidden !== hideButton) backToTop.hidden = hideButton;
    placeButton();
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const measureHeader = () => {
    root.style.setProperty('--law-header-height', `${header.offsetHeight}px`);
    applyOffset(!header.classList.contains('is-scroll-hidden'));
    schedule();
  };
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href*="#"]') : null;
    if (link && !link.hasAttribute('data-copy-url') && link.hash && link.origin === location.origin && link.pathname === location.pathname) jumpPending = true;
  }, true);
  new ResizeObserver(measureHeader).observe(header);
  measureHeader();
  showHeader(true);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  header.addEventListener('focusin', () => { showHeader(true); movement = 0; schedule(); });
  header.addEventListener('focusout', schedule);
  menu?.addEventListener('toggle', () => { movement = 0; schedule(); });
  // Menüs, native Dialoge und Einwilligung können sich ohne Scroll-Ereignis ändern.
  new MutationObserver(schedule).observe(document.body, {
    subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'aria-expanded', 'data-copy-state'],
  });
  const pageEndObserver = new IntersectionObserver(schedule);
  if (footer) pageEndObserver.observe(footer);
  if (consent) pageEndObserver.observe(consent);
  backToTop.addEventListener('click', () => {
    showHeader(true);
    // Der verschwindende Knopf lässt den Tastaturfokus am erreichbaren Seitenanfang zurück.
    header.querySelector<HTMLElement>('.law-wordmark')?.focus({ preventScroll: true });
    beginRide();
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    schedule();
  });
  schedule();
}
