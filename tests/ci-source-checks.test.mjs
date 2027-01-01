import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';
import { sourceCheckKey, findCheckedPullRequest } from '../scripts/ci-source-checks.mjs';

const scope = {
  buildTargets: ['portal'], deployTargets: ['portal'], uiTargets: ['portal'], a11yTargets: [], compatTargets: [], searchTargets: [],
  runFullCorpusSmoke: false, runD1Sync: false, runDetails: false, editorialOnly: false, changedLaw: null,
  runContentCheck: true, runKnowledgeCheck: true, checkPortal: true, checkLaw: false, runUnitTests: true, runCorpusTests: false, closureKnown: true };
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const tree = 'c'.repeat(40);
const commit = 'd'.repeat(40);
const key = sourceCheckKey(base, tree, scope);
const repo = { owner: 'test', repo: 'portal' };
const repository = { full_name: 'test/portal' };
const pull = { number: 42, merged_at: '2026-01-01', merge_commit_sha: commit, head: { sha: head, repo: repository }, base: { ref: 'main', repo: repository } };
const run = { id: 7, run_attempt: 2, event: 'pull_request', path: '.github/workflows/pull-request.yml', conclusion: 'success',
  head_repository: repository, head_sha: head, html_url: 'https://github.com/test/portal/actions/runs/7' };
const step = { name: `Quellprüfung PR 42 ${key}`, conclusion: 'success' };
const job = { name: 'quality', conclusion: 'success', steps: [step] };

const selection = { run_ui_smoke: 'true', a11y_targets: '', run_full_corpus_smoke: 'false', run_d1_sync: 'false' };
const results = [
  { name: 'classify', conclusion: 'success' }, { name: 'browser_smoke', conclusion: 'success' },
  ...['accessibility_smoke', 'd1_seed', 'full_corpus_smoke', 'd1_token_check'].map((name) => ({ name, conclusion: 'skipped' })),
];

function lookup(pulls = [pull], runs = [run], jobs = [job], checks = results) {
  const github = { rest: {
    repos: { listPullRequestsAssociatedWithCommit: async (params) => {
      assert.equal(params.commit_sha, commit);
      return { data: pulls };
    } },
    actions: {
      listWorkflowRuns: async (params) => {
        assert.equal(params.head_sha, head);
        assert.equal(params.workflow_id, 'pull-request.yml');
        return { data: { workflow_runs: runs } };
      },
      listJobsForWorkflowRunAttempt: async (params) => {
        assert.equal(params.run_id, run.id);
        assert.equal(params.attempt_number, run.run_attempt);
        return { data: { jobs: [...jobs, ...checks] } };
      },
    },
  } };
  return findCheckedPullRequest(github, repo, commit, key, selection);
}

test('Quellprüfungen sind an Basis, Baum und jeden geprüften Scope gebunden', () => {
  assert.ok(/^[0-9a-f]{64}$/u.test(key));
  assert.notEqual(sourceCheckKey(head, tree, scope), key);
  assert.notEqual(sourceCheckKey(base, commit, scope), key);
  for (const flag of Object.keys(scope)) assert.notEqual(sourceCheckKey(base, tree, { ...scope, [flag]: !scope[flag] }), key);
  for (const invalid of ['HEAD', '0'.repeat(40), undefined]) assert.equal(sourceCheckKey(invalid, tree, scope), '');
});

test('Squash-Merge übernimmt nur den erfolgreichen Prüfvermerk des zugeordneten PR-Versuchs', async () => {
  assert.equal(await lookup(), run.html_url);
  for (const pulls of [[], [pull, pull], [{ ...pull, merged_at: null }], [{ ...pull, merge_commit_sha: head }],
    [{ ...pull, head: { sha: head, repo: { full_name: 'fork/portal' } } }]]) assert.equal(await lookup(pulls), null);
  for (const change of [{ head_sha: commit }, { event: 'push' }, { path: 'other.yml' }, { conclusion: 'cancelled' },
    { head_repository: null }]) assert.equal(await lookup([pull], [{ ...run, ...change }]), null);
  for (const jobs of [[], [{ ...job, name: 'preview' }],
    [{ ...job, steps: [{ ...step, name: step.name.replace('42', '41') }] }],
    [{ ...job, steps: [{ ...step, conclusion: 'skipped' }] }]]) assert.equal(await lookup([pull], [run], jobs), null);
});

test('Kein Rückgriff auf einen älteren Erfolg nach fehlgeschlagenem oder übersprungenem Pflichtlauf', async () => {
  const attempts = [{ ...run, conclusion: 'failure' }, run];
  for (const name of ['classify', 'quality', 'browser_smoke']) {
    const jobs = [...results, job].map((j) => j.name === name ? { ...j, conclusion: 'failure' } : j);
    await assert.rejects(lookup([pull], attempts, jobs, []), { code: 'FAILED_REQUIRED_CHECK' });
  }
  assert.equal(await lookup([pull], [run], [job], results.slice(1)), null);
  const skipped = results.map((j) => j.name === 'browser_smoke' ? { ...j, conclusion: 'skipped' } : j);
  assert.equal(await lookup([pull], [run], [job], skipped), null);
  assert.equal(await lookup([pull], [{ ...run, conclusion: 'cancelled' }, run]), null);
});

test('PR, Vorschau und Release verdrahten die gewählten Prüfungen und die Sicherheitsgrenzen', () => {
  const read = (file) => readFileSync(new URL('../.github/' + file, import.meta.url), 'utf8');
  const pr = parse(read('workflows/pull-request.yml')).jobs;
  const workflow = read('workflows/deploy.yml');
  const release = parse(workflow).jobs;
  for (const name of ['classify', 'quality', 'browser_smoke', 'accessibility_smoke']) {
    assert.ok(pr[name]);
    assert.ok(pr.preview.needs.includes(name));
    assert.ok(pr.preview.if.includes('needs.' + name + ".result == 'success'"));
  }
  assert.match(pr['cleanup-preview'].if, /action == 'closed'/u);
  assert.match(pr.accessibility_smoke.if, /a11y_targets != ''/u);
  assert.match(pr.browser_smoke.if, /run_ui_smoke == 'true'/u);
  for (const name of ['deploy', 'd1_sync']) {
    assert.ok(release[name].needs.includes('runtime_smoke'));
    assert.match(release[name].if, /needs\.runtime_smoke\.result == 'success'/u);
    assert.doesNotMatch(release[name].if, /runtime_smoke\.result == 'skipped'/u);
  }
  assert.match(release.deploy.if, /needs\.d1_sync\.result == 'skipped' && \(github\.event_name != 'push' \|\| needs\.classify\.outputs\.run_d1_sync == 'false'\)/u);
  assert.match(release.build.steps.find((step) => step.uses === './.github/actions/source-checks').if, /checked_pr_run == ''/u);
  assert.doesNotMatch(workflow, /norms:runtime:d1-sync -- --(?:full|apply-schema)|pr-site-build|HAUSHALT_VORSCHAU: '1'/u);
  const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
  for (const source of [workflow, read('workflows/pull-request.yml'), read('workflows/full-corpus-smoke.yml'),
    read('actions/source-checks/action.yml'), ...Object.values(scripts)]) {
    for (const [, command, app] of source.matchAll(/\bnpm run ([\w:-]+)(?: --workspace @ostrecht\/(\w+))?/gu)) {
      const available = app ? JSON.parse(readFileSync(new URL('../apps/' + app + '/package.json', import.meta.url), 'utf8')).scripts : scripts;
      assert.ok(Object.hasOwn(available, command), command);
    }
  }
});
