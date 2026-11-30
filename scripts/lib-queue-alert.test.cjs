const { test } = require('node:test');
const assert = require('node:assert/strict');
const { collectQueue, formatWait, queueLimitMin, queueMessage } = require('./lib/queue-alert.cjs');

const NOW = new Date('2026-11-29T12:00:00Z');
const run = (over) => ({
  databaseId: 1,
  workflowName: 'CI',
  headBranch: 'main',
  status: 'queued',
  createdAt: '2026-11-29T09:00:00Z',
  url: 'https://github.com/o/r/actions/runs/1',
  ...over,
});

// gh falso: respostas por trecho dos argumentos; ausente = null (gh falhou).
const fakeGh = (answers) => (args) => {
  const key = args.join(' ');
  for (const [needle, value] of answers) if (key.includes(needle)) return value;
  return null;
};

test('queueLimitMin reads QG_QUEUE_ALERT_MIN and defaults to 60', () => {
  assert.equal(queueLimitMin({}), 60);
  assert.equal(queueLimitMin({ QG_QUEUE_ALERT_MIN: '15' }), 15);
  assert.equal(queueLimitMin({ QG_QUEUE_ALERT_MIN: 'x' }), 60);
  assert.equal(queueLimitMin({ QG_QUEUE_ALERT_MIN: '0' }), 60);
});

test('formatWait shows minutes under an hour and whole hours after', () => {
  assert.equal(formatWait(45), '45 min');
  assert.equal(formatWait(180), '3 h');
  assert.equal(formatWait(119), '1 h');
});

test('collectQueue flags the oldest queued run past the limit, in UTC', () => {
  const gh = fakeGh([
    [
      'run list',
      JSON.stringify([run({ databaseId: 2, createdAt: '2026-11-29T11:00:00Z' }), run({ databaseId: 1 })]),
    ],
    ['jobs', 'ubuntu-latest'],
  ]);
  const q = collectQueue('o/r', gh, NOW, { env: {} });
  assert.equal(q.minutes, 180);
  assert.equal(q.id, 1);
  assert.equal(q.selfHosted, false);
  assert.equal(queueMessage(q), 'na fila há 3 h — runner offline?');
});

test('collectQueue ignores a run queued for only 10 minutes and honours the env limit', () => {
  const fresh = fakeGh([['run list', JSON.stringify([run({ createdAt: '2026-11-29T11:50:00Z' })])]]);
  assert.equal(collectQueue('o/r', fresh, NOW, { env: {} }), null);
  assert.equal(collectQueue('o/r', fresh, NOW, { env: { QG_QUEUE_ALERT_MIN: '5' } }).minutes, 10);
});

test('collectQueue filters by branch and tolerates gh failures', () => {
  const gh = fakeGh([['run list', JSON.stringify([run({ headBranch: 'feat/x' })])]]);
  assert.equal(collectQueue('o/r', gh, NOW, { branches: ['main'], env: {} }), null);
  assert.equal(collectQueue('o/r', gh, NOW, { branches: ['main', 'feat/x'], env: {} }).branch, 'feat/x');
  assert.equal(
    collectQueue('o/r', () => null, NOW, { env: {} }),
    null,
  );
  assert.equal(
    collectQueue('o/r', () => 'não é json', NOW, { env: {} }),
    null,
  );
  assert.equal(collectQueue(null, gh, NOW, { env: {} }), null);
});

test('self-hosted jobs list the runners when allowed and point to the API otherwise', () => {
  const allowed = fakeGh([
    ['run list', JSON.stringify([run()])],
    ['jobs', 'r,self-hosted'],
    ['actions/runners', 'runner-a\toffline\nrunner-b\tonline'],
  ]);
  const q = collectQueue('o/r', allowed, NOW, { env: {} });
  assert.equal(q.selfHosted, true);
  assert.deepEqual(q.runners, [
    { name: 'runner-a', status: 'offline' },
    { name: 'runner-b', status: 'online' },
  ]);
  assert.equal(
    queueMessage(q),
    'na fila há 3 h — runner offline? (self-hosted: runner-a offline, runner-b online)',
  );
  const denied = fakeGh([
    ['run list', JSON.stringify([run()])],
    ['jobs', 'self-hosted'],
  ]);
  const d = collectQueue('o/r', denied, NOW, { env: {} });
  assert.equal(d.runners, null);
  assert.equal(
    queueMessage(d),
    'na fila há 3 h — runner offline? (self-hosted: confira gh api repos/o/r/actions/runners)',
  );
  assert.equal(queueMessage(null), '');
});
