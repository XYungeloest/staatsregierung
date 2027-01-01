import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import postcss, { type AtRule, type ChildNode, type Container, type Document, type Root, type Rule } from 'postcss';

const STYLES_DIR = fileURLToPath(new URL('../packages/shared/src/styles/', import.meta.url));
const RECHT_STYLES_DIR = fileURLToPath(new URL('../apps/recht/src/styles/', import.meta.url));
const HEX_COLOR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z])/iu;

interface Finding {
  file: string;
  line: number;
  selector: string;
  prop: string;
  value: string;
}

/**
 * Typoskala aus foundation.css in aufsteigender Reihenfolge; der Vergleich läuft über den Index,
 * damit „mindestens diese Stufe“ prüfbar ist.
 */
const TEXT_SCALE = ['--text-2xs', '--text-xs', '--text-sm', '--text-base', '--text-base-plus', '--text-md', '--text-lg', '--text-lg-plus', '--text-xl'];
const RECHT_TEXT_SCALE = ['--fs-micro', '--fs-caption', '--fs-meta', '--fs-ui', '--fs-ui-lg', '--fs-body', '--fs-h4', '--fs-h3', '--fs-h2', '--fs-h1', '--fs-display-lg'];
const SCALES = [TEXT_SCALE, RECHT_TEXT_SCALE];
const OUTLINE_MINIMUMS: Array<{ match: RegExp; minimum: string; what: string }> = [
  { match: /\.outline-list\s+a$/u, minimum: '--text-sm', what: 'Einträge der Inhaltsübersicht' },
  { match: /\.outline-label$/u, minimum: '--text-xs', what: 'Gliederungszeichen der Inhaltsübersicht' },
  { match: /^\.norm-outline(?:--desktop|--sheet|__list(?:\s+a)?)$/u, minimum: '--fs-meta', what: 'Einträge der Inhaltsübersicht' },
  { match: /^\.norm-outline__(?:summary|filter)$/u, minimum: '--fs-caption', what: 'Kopf- und Fußzeile der Inhaltsübersicht' },
];

/** Stufe einer Schriftgrößen-Variable innerhalb ihrer Skala; -1, wenn keine Skala sie kennt. */
function scaleRank(token: string | undefined): { scale: string[]; index: number } | undefined {
  if (!token) return undefined;
  for (const scale of SCALES) {
    const index = scale.indexOf(token);
    if (index >= 0) return { scale, index };
  }
  return undefined;
}

function insideAtRule(node: ChildNode, names: string[]): boolean {
  let parent: Container | Document | undefined = node.parent;
  while (parent && parent.type !== 'root' && parent.type !== 'document') {
    if (parent.type === 'atrule' && names.includes((parent as AtRule).name)) return true;
    parent = parent.parent as Container | Document | undefined;
  }
  return false;
}

// Prüfe die fachlichen Grenzen unmittelbar. Die Zahl der Umbrüche, Abstände und
// absichtlichen Überschreibungen hängt vom aktuellen Entwurf ab.
function checkStyles(directory: string) {
  const findings: string[] = [];
  for (const file of readdirSync(directory).filter((name) => name.endsWith('.css'))) {
    const root = postcss.parse(readFileSync(directory + file, 'utf8'), { from: file });
    root.walkDecls((decl) => {
      if (file !== 'print.css' && /^(border|background)/u.test(decl.prop) && HEX_COLOR.test(decl.value)) {
        findings.push(file + ':' + decl.source?.start?.line + ' – Farbrolle für ' + decl.prop + ' verwenden');
      }
    });
  }
  assert.deepEqual(findings, []);
}

test('Flächen und Rahmen verwenden Farbrollen', () => {
  checkStyles(STYLES_DIR);
  checkStyles(RECHT_STYLES_DIR);
});

test('Stilwächter: die Inhaltsübersicht bleibt lesbar (Einträge mindestens --fs-meta, Kopf- und Fußzeilen --fs-caption)', () => {
  const outlineFontSizes: Finding[] = [];
  for (const file of readdirSync(RECHT_STYLES_DIR).filter((name) => name.endsWith('.css'))) {
    const root = postcss.parse(readFileSync(RECHT_STYLES_DIR + file, 'utf8'), { from: file });
    root.walkDecls('font-size', (decl) => {
      const rule = decl.parent;
      if (rule?.type !== 'rule' || insideAtRule(decl, ['print'])) return;
      for (const selector of rule.selectors) {
        if (OUTLINE_MINIMUMS.some(({ match }) => match.test(selector))) {
          outlineFontSizes.push({ file, line: decl.source?.start?.line ?? 0, selector, prop: decl.prop, value: decl.value });
        }
      }
    });
  }
  assert.ok(outlineFontSizes.length > 0, 'Die Schriftgröße der Inhaltsübersicht muss ausdrücklich gesetzt sein.');
  const problems = outlineFontSizes.flatMap((entry) => {
    const rule = OUTLINE_MINIMUMS.find(({ match }) => entry.selector.split(',').map((part) => part.replace(/\s+/gu, ' ').trim()).some((part) => match.test(part)));
    if (!rule) return [];
    const rank = scaleRank(entry.value.match(/--(?:text|fs)-[a-z0-9-]+/u)?.[0]);
    const minimum = scaleRank(rule.minimum);
    if (rank && minimum && rank.scale === minimum.scale && rank.index >= minimum.index) return [];
    return [`  ${entry.file}:${entry.line} ${entry.selector} { font-size: ${entry.value} } – ${rule.what} brauchen mindestens var(${rule.minimum})`];
  });
  assert.deepEqual(problems, [], `Navigations- und Listeneinträge stehen nie unter der Lesegrenze:\n${problems.join('\n')}`);
});

test('Stilwächter OstRecht: der Fokusring ist mindestens 3 px breit', () => {
  const tokens = readFileSync(`${RECHT_STYLES_DIR}tokens.css`, 'utf8');
  const width = Number.parseFloat(tokens.match(/--focus-width:\s*([\d.]+)px/u)?.[1] ?? '0');
  assert.ok(width >= 3, `--focus-width ist ${width}px, mindestens 3px (Fokusstärke beider Portale).`);
});

/**
 * Überschriftenelemente stehen nie in --fs-micro: Rubriken der Seitenspalten und des Fußes bleiben
 * Etiketten (.r-label), aber ein h1/h2/h3 setzt mindestens --fs-caption (base.css `h2.r-label`).
 * Geprüft werden alle font-size-Deklarationen, deren Selektor ein Überschriftenelement nennt.
 */
test('Stilwächter OstRecht: kein Überschriftenselektor setzt --fs-micro', () => {
  const findings: string[] = [];
  for (const file of readdirSync(RECHT_STYLES_DIR).filter((name) => name.endsWith('.css')).sort()) {
    const root = postcss.parse(readFileSync(`${RECHT_STYLES_DIR}${file}`, 'utf8'), { from: file }) as Root;
    root.walkDecls('font-size', (decl) => {
      const rule = decl.parent;
      if (!rule || rule.type !== 'rule' || !decl.value.includes('--fs-micro')) return;
      const heading = (rule as Rule).selectors.filter((selector) => /(^|[\s>+~,])h[1-3](?![\w-])/u.test(selector));
      if (heading.length > 0) findings.push(`${file}:${decl.source?.start?.line ?? 0} ${heading.join(', ')}`);
    });
  }
  assert.deepEqual(findings, [], `Überschriften stehen mindestens in --fs-caption:\n${findings.join('\n')}`);
});
