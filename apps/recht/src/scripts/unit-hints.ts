// Ein Hinweis für die ganze Lesefassung. Der transparente Rand überbrückt den Weg zur Hilfe.
const hint = document.createElement('div');
hint.id = 'unit-tool-hint';
hint.className = 'unit-hint';
hint.setAttribute('role', 'tooltip');
const text = document.createElement('span');
hint.append(text);
hint.hidden = true;
document.body.append(hint);
let owner: HTMLElement | null = null;
let pending: number | undefined;
let warmUntil = 0;
let focusFrame = 0;

function tool(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-tool-hint]') : null;
}

function hide() {
  clearTimeout(pending);
  if (!owner) return;
  owner.removeAttribute('aria-describedby');
  owner = null;
  warmUntil = performance.now() + 450;
  hint.hidden = true;
}

function show(next: HTMLElement) {
  hide();
  owner = next;
  text.textContent = next.dataset.toolHint!;
  next.setAttribute('aria-describedby', hint.id);
  hint.style.left = '0px';
  hint.style.top = '0px';
  hint.hidden = false;
  const box = next.getBoundingClientRect();
  const { width, height } = hint.getBoundingClientRect();
  const left = box.left + (box.width - width) / 2;
  const top = box.bottom + height < innerHeight ? box.bottom - 1 : box.top - height + 1;
  hint.style.left = Math.max(8, Math.min(document.documentElement.clientWidth - width - 8, left)) + 'px';
  hint.style.top = Math.max(4, top) + 'px';
}

document.addEventListener('pointerover', event => {
  const next = tool(event.target);
  if (event.pointerType === 'touch' || !next || next === owner) return;
  hide();
  if (performance.now() < warmUntil) show(next);
  else pending = window.setTimeout(() => show(next), 320);
});
document.addEventListener('pointerout', event => {
  if (!tool(event.target) && !hint.contains(event.target as Node)) return;
  if (event.relatedTarget instanceof Node && (hint.contains(event.relatedTarget) || owner?.contains(event.relatedTarget))) return;
  hide();
});
document.addEventListener('focusin', event => {
  const next = tool(event.target);
  if (next?.matches(':focus-visible')) {
    show(next);
    // Ein durch die Tabulatortaste ausgelöster Bildlauf kann auf den Fokus folgen.
    cancelAnimationFrame(focusFrame);
    focusFrame = requestAnimationFrame(() => { if (!owner && next.matches(':focus-visible')) show(next); });
  }
});
document.addEventListener('focusout', event => { if (tool(event.target)) hide(); });
function dismiss() {
  cancelAnimationFrame(focusFrame);
  hide();
}
document.addEventListener('keydown', event => { if (event.key === 'Escape') dismiss(); });
document.addEventListener('click', dismiss);
window.addEventListener('resize', hide);
window.addEventListener('scroll', hide, { passive: true });

export {};
