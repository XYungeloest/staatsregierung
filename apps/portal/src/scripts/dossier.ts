import { lineMarker } from './line-marker.ts';
import './line-marker.css';

export function followSections(contents: HTMLDetailsElement) {
  const track = contents.querySelector('ul')!;
  const items = Array.from(track.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')).flatMap(link => {
    const section = document.getElementById(link.hash.slice(1));
    return section ? [{ link, section }] : [];
  });
  const first = items[0];
  if (!first) return;
  track.classList.add('line-track');
  const mark = lineMarker(track);
  let current: HTMLAnchorElement | undefined;

  function activate(link: HTMLAnchorElement) {
    if (current === link) return;
    current?.removeAttribute('aria-current');
    link.setAttribute('aria-current', 'location');
    current = link;
    mark(link);
    const nav = contents.parentElement!;
    if (nav.scrollHeight > nav.clientHeight && !nav.matches(':focus-within')) {
      const row = link.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (row.top < bounds.top) nav.scrollTop += row.top - bounds.top;
      if (row.bottom > bounds.bottom) nav.scrollTop += row.bottom - bounds.bottom;
    }
  }

  function read() {
    const line = Math.min(innerHeight * .25, 180);
    let active: typeof first | undefined;
    let closest = -Infinity;
    for (const item of items) {
      const box = item.section.getBoundingClientRect();
      if (!box.height || box.top > line || box.top < closest) continue;
      // Eine Unterüberschrift übernimmt erst an der Leselinie und nur für ihren Abschnitt.
      if (active && active.section.contains(item.section)) {
        if (box.bottom <= line) continue;
        // Stehen beide Inhalte nebeneinander, zählt die bewusst gewählte Spalte.
        const sibling = item.section.previousElementSibling;
        if (active.link.hash === location.hash && sibling && sibling.getBoundingClientRect().right <= box.left) continue;
      }
      active = item;
      closest = box.top;
    }
    // Beim Wiederöffnen liegt das Verzeichnis vor dem gesamten Artikel.
    // Ohne Abschnitt an der Leselinie bleibt die zuletzt gelesene Stelle markiert.
    activate(active?.link ?? current ?? first.link);
  }
  let frame = 0;
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; read(); });
  }
  function jump() {
    const target = document.querySelector(':target');
    const match = items.findLast(item => item.section.contains(target));
    if (match) activate(match.link);
    else read();
  }
  for (const { link } of items) link.addEventListener('click', () => activate(link));
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('hashchange', jump);
  window.addEventListener('pageshow', jump);
  // Nach dem Neuladen eines Programmtreffers stellen manche Browser nur die
  // Leseposition wieder her. Tab soll beim ersten Schritt des Programms bleiben.
  const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  if (navigation?.type === 'reload' && location.hash.startsWith('#programm-')) {
    const resume = () => requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('.funding h3:target');
      if (!heading || document.activeElement !== document.body) return;
      const box = heading.getBoundingClientRect();
      if (box.top >= 0 && box.bottom <= innerHeight) heading.focus({ preventScroll: true });
    });
    if (document.readyState === 'complete') resume();
    else window.addEventListener('pageshow', resume, { once: true });
  }
  new ResizeObserver(schedule).observe(contents.closest('.dossier-layout')!);
  jump();
}
