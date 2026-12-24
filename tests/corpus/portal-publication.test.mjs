import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'parse5';

import report from '../../content/portal/verfassungsschutzbericht-2026.json' with { type: 'json' };

// Die redaktionellen Suchtexte stehen außerhalb der Leseansicht. Die Struktur des
// amtlichen Textes einschließlich der Tabellen wird gegen den HTML-Export geprüft.
function text(node) {
  return node.value ?? (node.childNodes ?? []).map(text).join('');
}

function clean(node) {
  return text(node).replace(/\s+/gu, ' ').trim();
}

test('Kurzausgabe bewahrt Wortlaut, Überschriftenfolge und Tabellenzellen der Quelle', () => {
  const html = parse(readFileSync(report.source, 'utf8')).childNodes.find((node) => node.tagName === 'html');
  const body = html.childNodes.find((node) => node.tagName === 'body');
  const expected = body.childNodes.filter(clean).map((node) => {
    if (node.tagName !== 'table') return [node.tagName, clean(node)];
    const rows = node.childNodes.flatMap((group) => group.childNodes.filter((row) => row.tagName === 'tr'));
    return ['table', rows.map((row) => row.childNodes.filter((cell) => cell.tagName === 'td').map(clean))];
  });
  const actual = [report.title, report.subtitle, report.country].map((line) => ['p', line]);
  for (const section of report.sections) {
    actual.push(['h1', section.title]);
    for (const block of section.blocks) {
      if (typeof block === 'string') actual.push(['p', block]);
      else if (block.heading) actual.push(['h2', block.heading]);
      else actual.push(['table', [block.headers, ...block.rows]]);
    }
    actual.push(['p', section.sources]);
  }
  actual.push(['p', 'Herausgeber'], ['p', report.publisher], ['p', report.placeAndDate]);
  assert.deepEqual(actual, expected);
});

test('Download und HTML-Quelle gehören zum selben datierten Herausgebernachweis', () => {
  const { sources } = JSON.parse(readFileSync('knowledge/sources.json', 'utf8'));
  const source = sources.find((entry) => entry.path === 'public' + report.pdf);
  assert.equal(source?.date, report.date);
  assert.equal(source.paths.html, report.source);
  assert.match(source.sha256, /^[0-9a-f]{64}$/u); // knowledge:check prüft die Datei gegen den Hash.
});
