import { lineMarker } from './line-marker.ts';

const panel = document.getElementById('auswahl')!;
const place = panel.querySelector<HTMLSelectElement>('#ort')!;
const topic = panel.querySelector<HTMLSelectElement>('#instrument')!;
const status = panel.querySelector<HTMLElement>('[role=status]')!;
const local = panel.querySelector<HTMLAnchorElement>('[data-local]')!;
const rules = panel.querySelector<HTMLAnchorElement>('[data-rules]')!;
const term = panel.querySelector<HTMLElement>('[data-term]')!;
const mark = lineMarker(panel.querySelector<HTMLElement>('.line-track')!);
const rows = new Map(Array.from(document.querySelectorAll<HTMLElement>('.orte li'), row => [row.id, row]));
const directory = document.getElementById('ortsliste')!;
const toggle = document.querySelector<HTMLButtonElement>('[aria-controls="ortsliste"]')!;
function showDirectory(open: boolean) {
  directory.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? 'Ortsverzeichnis schließen' : 'Ortsverzeichnis anzeigen';
}
toggle.addEventListener('click', () => showDirectory(Boolean(directory.hidden)));
showDirectory(false);

const sections = new Map(Array.from(document.querySelectorAll<HTMLElement>('#regeln article'), item => [item.id, item]));
const planning = (key: string) => ['erhaltung', 'bauland', 'eigentum'].includes(key);

function render(confirm = false) {
  const key = topic.value;
  const row = rows.get(place.value);
  const title = sections.get(key)?.querySelector('h3')?.textContent ?? 'Alle Instrumente';
  const town = place.selectedOptions[0].textContent;
  const radio = panel.querySelector<HTMLInputElement>(`input[value="${key}"]`)!;
  radio.checked = true;
  mark(radio.labels![0]);
  const message = [town, title, planning(key) ? 'Grundstück und örtliche Ausweisung gesondert prüfen.' : ''].filter(Boolean).join(' · ');
  status.toggleAttribute('data-confirmed', confirm);
  if (status.textContent !== message) status.textContent = message;
  panel.querySelector<HTMLElement>('[data-intro]')!.hidden = !!key;
  for (const p of panel.querySelectorAll<HTMLElement>('[data-period]')) p.hidden = p.dataset.period !== key;
  toggle.hidden = planning(key);
  if (planning(key) || row) showDirectory(Boolean(row && !planning(key)));
  for (const item of rows.values()) {
    item.hidden = planning(key) || (!!row && row !== item);
    for (const detail of item.querySelectorAll<HTMLElement>('[data-for]')) {
      detail.hidden = !!key && !detail.dataset.for!.split(' ').includes(key);
    }
  }
  for (const section of sections.values()) section.hidden = !!key && section.id !== key;
  term.hidden = !row || key !== 'kuendigung';
  term.textContent = term.hidden ? '' : row!.querySelector('span')!.textContent;
  rules.href = '#' + (key || 'regeln');
  const link = row?.querySelector<HTMLAnchorElement>('a[data-for]:not([hidden]), span:not([hidden]) a');
  local.hidden = planning(key);
  local.href = key && link ? link.href : '#' + (row?.id ?? 'ortsverzeichnis');
  local.textContent = !row ? 'Zum Ortsverzeichnis' : !key ? `Alle Begründungen für ${town}`
    : key === 'kappung' ? 'Gebiete nach § 1' : `Örtliche Begründung für ${town}`;
}

function choose() {
  const url = new URL(location.href);
  url.hash = '';
  for (const [name, value] of [['thema', topic.value], ['ort', place.value]]) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  if (url.href !== location.href) history.pushState(null, '', url);
  render(true);
}

function restore() {
  const params = new URLSearchParams(location.search);
  const hash = location.hash.slice(1);
  let key = params.get('thema') ?? '';
  let id = params.get('ort') ?? '';
  // Ein direkt adressierter Ort oder Abschnitt hat Vorrang vor widersprechenden Filtern.
  if (sections.has(hash) && key) key = hash;
  if (['orte', 'ortsverzeichnis', 'ortsliste'].includes(hash) && planning(key)) key = '';
  if (rows.has(hash)) {
    if (id) id = hash;
    if (planning(key)) key = '';
  }
  topic.value = sections.has(key) ? key : '';
  place.value = rows.has(id) ? id : '';
  const target = rows.get(hash) ?? sections.get(hash);
  const reveal = target && (target.hidden || (rows.has(hash) && directory.hidden));
  render();
  if (rows.has(hash) || ['orte', 'ortsverzeichnis', 'ortsliste'].includes(hash)) showDirectory(true);
  if (reveal) {
    target.focus({ preventScroll: true });
    target.scrollIntoView();
  }
}

panel.addEventListener('change', event => {
  if (event.target instanceof HTMLInputElement) topic.value = event.target.value;
  choose();
});
panel.querySelector('button')!.addEventListener('click', () => {
  place.value = topic.value = '';
  choose();
});
window.addEventListener('popstate', () => requestAnimationFrame(restore));
window.addEventListener('pageshow', () => requestAnimationFrame(restore));
window.addEventListener('hashchange', restore);
panel.inert = false;
restore();
