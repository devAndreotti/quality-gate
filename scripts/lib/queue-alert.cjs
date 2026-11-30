// Run parado na fila do GitHub Actions: sinal de runner offline (frota, painel e HTML do projeto).
// `gh(args)` devolve a saída do gh ou null; nunca lança.

// ponytail: só `queued`; `pending` no Actions é espera de concurrency/ambiente, não runner caído.
function queueLimitMin(env = process.env) {
  const n = Number(env.QG_QUEUE_ALERT_MIN);
  return Number.isFinite(n) && n > 0 ? n : 60;
}

function formatWait(minutes) {
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
}

function parseList(text) {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// Run `queued` mais velho além do limite (branches: null = todas) ou null.
function collectQueue(slug, gh, now, { branches = null, env = process.env } = {}) {
  if (!slug) return null;
  const limit = queueLimitMin(env);
  const runs = parseList(
    gh([
      'run',
      'list',
      '--repo',
      slug,
      '--status',
      'queued',
      '--limit',
      '50',
      '--json',
      'databaseId,workflowName,headBranch,status,createdAt,url',
    ]) || '[]',
  );
  const stale = runs
    .filter((r) => r.status === 'queued' && (!branches || branches.includes(r.headBranch)))
    .map((r) => ({ run: r, minutes: Math.floor((now.getTime() - Date.parse(r.createdAt)) / 60000) }))
    .filter((r) => r.minutes >= limit)
    .sort((a, b) => b.minutes - a.minutes)[0];
  if (!stale) return null;
  const { run, minutes } = stale;
  const labels = gh([
    'api',
    `repos/${slug}/actions/runs/${run.databaseId}/jobs`,
    '--jq',
    '[.jobs[] | select(.status != "completed") | .labels[]] | unique | join(",")',
  ]);
  const selfHosted = String(labels || '')
    .split(',')
    .includes('self-hosted');
  let runners = null;
  if (selfHosted) {
    const out = gh([
      'api',
      `repos/${slug}/actions/runners`,
      '--jq',
      '.runners[] | "\\(.name)\\t\\(.status)"',
    ]);
    const list = String(out || '')
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name, status] = line.split('\t');
        return { name, status };
      });
    runners = list.length ? list : null;
  }
  return {
    id: run.databaseId,
    workflow: run.workflowName,
    branch: run.headBranch,
    url: run.url,
    minutes,
    selfHosted,
    runners,
    slug,
  };
}

function queueMessage(q) {
  if (!q) return '';
  const base = `na fila há ${formatWait(q.minutes)} — runner offline?`;
  if (!q.selfHosted) return base;
  const hint = q.runners
    ? q.runners.map((r) => `${r.name} ${r.status}`).join(', ')
    : `confira gh api repos/${q.slug}/actions/runners`;
  return `${base} (self-hosted: ${hint})`;
}

module.exports = { collectQueue, formatWait, queueLimitMin, queueMessage };
