import { createHash } from 'node:crypto';

// Der Baum bindet auch Lockdatei, Prüfskripte, Workflows und lokale Actions.
// Nur deterministische Auswahl verwenden, keine PR-/Release-spezifischen URLs.
export function sourceCheckKey(base, tree, scope) {
  if (![base, tree].every((id) => /^[a-f0-9]{40}$/u.test(id) && !/^0+$/u.test(id))) return '';
  const flags = [scope.runContentCheck, scope.editorialOnly, scope.runKnowledgeCheck, scope.checkPortal,
    scope.checkLaw, scope.runUnitTests, scope.runCorpusTests, scope.runD1Check, scope.runD1Sync, scope.runFullCorpusSmoke, scope.runDetails];
  const targets = [scope.buildTargets, scope.deployTargets, scope.uiTargets, scope.a11yTargets, scope.compatTargets, scope.searchTargets];
  if (!flags.every((flag) => typeof flag === 'boolean') || !scope.closureKnown || !targets.every(Array.isArray)) return '';
  return createHash('sha256').update(JSON.stringify([base, tree, flags, targets, scope.changedLaw])).digest('hex');
}

// Nur der letzte Prüfversuch zählt. Der separate Schließlauf hat keinen Prüfauftrag.
export async function findCheckedPullRequest(github, repo, commit, key, selection) {
  if (!/^[a-f0-9]{64}$/u.test(key) || !['true', 'false'].includes(selection.run_d1_check)) return null;
  const fullName = `${repo.owner}/${repo.repo}`;
  const { data: associated } = await github.rest.repos.listPullRequestsAssociatedWithCommit({ ...repo, commit_sha: commit });
  const pulls = associated.filter((pr) => pr.merged_at && pr.merge_commit_sha === commit && pr.base.ref === 'main'
    && pr.base.repo.full_name === fullName && pr.head.repo?.full_name === fullName);
  if (pulls.length !== 1) return null;
  const [pr] = pulls;
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo, workflow_id: 'pull-request.yml', event: 'pull_request', head_sha: pr.head.sha, per_page: 5,
  });
  for (const run of data.workflow_runs) {
    if (run.event !== 'pull_request' || run.head_sha !== pr.head.sha || run.head_repository?.full_name !== fullName
      || run.path !== '.github/workflows/pull-request.yml') return null;
    const { data: jobs } = await github.rest.actions.listJobsForWorkflowRunAttempt({
      ...repo, run_id: run.id, attempt_number: run.run_attempt, per_page: 100,
    });
    const results = new Map(jobs.jobs.map((job) => [job.name, job]));
    if (results.get('classify')?.conclusion === 'skipped' && results.get('quality')?.conclusion === 'skipped'
      && jobs.jobs.some((job) => job.name.startsWith('cleanup-preview'))) continue;
    const expected = {
      classify: true, quality: true,
      browser_smoke: selection.run_ui_smoke === 'true',
      accessibility_smoke: Boolean(selection.a11y_targets),
      d1_seed: selection.run_full_corpus_smoke === 'true',
      full_corpus_smoke: selection.run_full_corpus_smoke === 'true',
      d1_token_check: selection.run_d1_check === 'true',
    };
    for (const [name, required] of Object.entries(expected)) {
      if (required && results.get(name)?.conclusion === 'failure') {
        throw Object.assign(new Error(`PR #${pr.number} – ${name} fehlgeschlagen (${run.html_url})`), { code: 'FAILED_REQUIRED_CHECK' });
      }
    }
    if (run.conclusion !== 'success' || Object.entries(expected).some(([name, required]) =>
      results.get(name)?.conclusion !== (required ? 'success' : 'skipped'))) return null;
    const passed = results.get('quality').steps?.some((step) =>
      step.name === `Quellprüfung PR ${pr.number} ${key}` && step.conclusion === 'success');
    return passed ? run.html_url : null;
  }
  return null;
}
