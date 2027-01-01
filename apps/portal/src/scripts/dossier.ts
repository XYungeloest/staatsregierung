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
    let active = first;
    const target = document.querySelector(':target');
    for (const item of items) {
      const box = item.section.getBoundingClientRect();
      if (box.top > line) continue;
      // 'Stand' und 'Chronologie' können nebeneinander liegen.
      if (item.section.contains(target) && box.bottom > line && item.link.hash === location.hash) {
        active = item;
        break;
      }
      if (!active.section.contains(item.section)) active = item;
    }
    activate(active.link);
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
  new ResizeObserver(schedule).observe(contents.closest('.dossier-layout')!);
  jump();
}
