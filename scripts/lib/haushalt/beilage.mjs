import { parse } from 'parse5';

const erlaubt = new Set(['body', 'section', 'div', 'p', 'span', 'br', 'h2', 'h3', 'table', 'thead', 'tbody', 'tr', 'td', 'th']);
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const text = (node) => node.value ?? (node.childNodes ?? []).map(text).join(node.tagName === 'br' ? ' ' : '');

/**
 * Nur Text, Gliederung und Tabellen aus dem amtlichen Dokument übernehmen.
 * Kein Quell-Markup, keine URLs, Stile, IDs oder freien Attribute weiterreichen.
 * Dieselbe Baumansicht liefert die Kontrollzeilen für den Titelabgleich.
 */
export function leseBeilage(html) {
  const dokument = parse(html).childNodes.find((n) => n.tagName === 'html');
  const body = dokument.childNodes.find((n) => n.tagName === 'body');
  const kopf = dokument.childNodes.find((n) => n.tagName === 'head');
  const titel = text(kopf.childNodes.find((n) => n.tagName === 'title')).trim();
  const zeilen = [];
  const absaetze = [];
  function render(node, imKopf = false) {
    if (node.nodeName === '#text') return escape(node.value);
    const tag = node.tagName;
    if (tag === 'img' && node.attrs.some((a) => a.name === 'src' && a.value.startsWith('data:image/png;base64,'))) return '';
    if (!erlaubt.has(tag)) throw new Error('Unbekanntes Element im Haushaltsplan: ' + node.nodeName);
    if (tag === 'br') return '<br>';
    if (tag === 'p' || tag === 'h2' || tag === 'h3') {
      absaetze.push({ tag, text: text(node).replace(/\s+/gu, ' ').trim() });
    }
    if (tag === 'tr') zeilen.push(node.childNodes.filter((n) => ['td', 'th'].includes(n.tagName)).map((n) => text(n).trim()));
    if (tag === 'h2' || tag === 'h3') zeilen.push([text(node).trim()]);
    const inhalt = node.childNodes.map((child) => render(child, imKopf || tag === 'thead')).join('');
    if (['body', 'span', 'div', 'section'].includes(tag)) return inhalt;
    if (tag === 'table') return '<div class="plantabelle" role="region" aria-label="Haushaltstabelle" tabindex="0"><table>' + inhalt + '</table></div>';
    const name = imKopf && tag === 'td' ? 'th' : tag;
    let attribute = name === 'th' ? ' scope="col"' : '';
    if (name === 'th' || name === 'td') {
      for (const { name: key, value } of node.attrs) {
        if (key !== 'rowspan' && key !== 'colspan') continue;
        if (!/^[1-9]\d{0,3}$/u.test(value)) throw new Error('Ungültige Zellverbindung');
        if (value !== '1') attribute += ' ' + key + '="' + value + '"';
      }
    }
    return '<' + name + attribute + '>' + inhalt + '</' + name + '>';
  }
  return { titel, html: render(body), zeilen, absaetze, sichttext: text(body) };
}
