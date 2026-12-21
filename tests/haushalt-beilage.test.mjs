import assert from 'node:assert/strict';
import test from 'node:test';
import { leseBeilage } from '../scripts/lib/haushalt/beilage.mjs';

const dokument = (body) => '<!doctype html><html><head><title>Beispielplan</title></head><body>' + body + '</body></html>';

test('Beilagen zeigen Originaltext und verbundene Zellen ohne Auszeichnung oder URLs aus der Quelle', () => {
  const ansicht = leseBeilage(dokument('<h2 id="ziel" onclick="f()">Einnahmen</h2>' +
    '<table style="background:url(//extern)"><thead><tr><td colspan="2">Gruppe &amp; Betrag</td></tr></thead>' +
    '<tbody><tr><td>Nord<br>Süd</td><td>1.300</td></tr></tbody></table><p>&lt;script&gt;</p>'));
  assert.equal(ansicht.titel, 'Beispielplan');
  assert.match(ansicht.html, /<th scope="col" colspan="2">Gruppe &amp; Betrag<\/th>/u);
  assert.match(ansicht.html, /Nord<br>Süd/u);
  assert.match(ansicht.html, /&lt;script&gt;/u);
  assert.doesNotMatch(ansicht.html, /onclick|extern|ziel|<script/u);
  assert.deepEqual(ansicht.zeilen[0], ['Einnahmen']);
});

test('Beilagen lehnen aktive Elemente, externe Grafiken und manipulierte Zellverbünde ab', () => {
  for (const inhalt of ['<script>x()</script>', '<img src="//extern">', '<iframe></iframe>',
    '<table><tr><td colspan="2x">X</td></tr></table>']) {
    assert.throws(() => leseBeilage(dokument(inhalt)), /Unbekanntes Element|Ungültige Zellverbindung/u);
  }
});
