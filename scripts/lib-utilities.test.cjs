const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { displayWidth, padEnd, renderTable, renderHeaderBox, renderSection } = require('./lib/console-ui.cjs');
const { repoFromRemoteUrl, splitRepo, resolveRepo, detectRepoFromGit } = require('./lib/github.cjs');
const {
  validatePolicy,
  policyHash,
  loadPolicy,
  buildState,
  writeState,
  hasPolicyFiles,
} = require('./lib/policy.cjs');

test('console-ui measures display width and pads strings correctly', () => {
  assert.equal(displayWidth('hello'), 5);
  assert.equal(displayWidth('🚀'), 2);
  assert.equal(displayWidth(''), 0);

  assert.equal(padEnd('abc', 5), 'abc  ');
  assert.equal(padEnd('abcdef', 4), 'abcdef');

  const table = renderTable(['A', 'B'], [['1', '2']]);
  assert.match(table, /┌───┬───┐/);
  assert.match(table, /│ A │ B │/);
  assert.match(table, /│ 1 │ 2 │/);

  const header = renderHeaderBox('Quality Gate', { width: 40 });
  assert.match(header, /Quality Gate/);

  const section = renderSection('Checks');
  assert.match(section, /CHECKS/);
});

test('console-ui displayWidth: caracteres logo antes e depois de cada faixa de emoji', () => {
  const width = (codePoint) => displayWidth(String.fromCodePoint(codePoint));

  // Pictogramas U+1F300..U+1FAFF (largura 2).
  assert.equal(width(0x1f2ff), 1);
  assert.equal(width(0x1f300), 2);
  assert.equal(width(0x1faff), 2);
  assert.equal(width(0x1fb00), 1);

  // Dingbats U+2600..U+27BF (largura 2).
  assert.equal(width(0x25ff), 1);
  assert.equal(width(0x2600), 2);
  assert.equal(width(0x27bf), 2);
  assert.equal(width(0x27c0), 1);
  // Marcas de texto do bloco ocupam uma coluna.
  assert.equal(width(0x2714), 1);
  assert.equal(width(0x2716), 1);

  // Setas e simbolos diversos U+2B00..U+2BFF (largura 2).
  assert.equal(width(0x2aff), 1);
  assert.equal(width(0x2b00), 2);
  assert.equal(width(0x2bff), 2);
  assert.equal(width(0x2c00), 1);
});

test('console-ui displayWidth: variation selector U+FE0F tem largura zero', () => {
  assert.equal(displayWidth('️'), 0);
  assert.equal(displayWidth('a️b'), 2);
  assert.equal(displayWidth('⚠️'), 2);
  assert.equal(padEnd('⚠️', 4), '⚠️  ');
});

test('console-ui renderTable, renderHeaderBox e renderSection geram saida exata', () => {
  assert.equal(
    renderTable(['A', 'B'], [['1', '2']]),
    ['┌───┬───┐', '│ A │ B │', '├───┼───┤', '│ 1 │ 2 │', '└───┴───┘'].join('\n'),
  );

  assert.equal(
    renderHeaderBox('Titulo', { width: 20 }),
    ['  ╭' + '─'.repeat(20) + '╮', '  │ ◆ Titulo' + ' '.repeat(11) + '│', '  ╰' + '─'.repeat(20) + '╯'].join(
      '\n',
    ),
  );
  assert.equal(
    renderHeaderBox('Titulo', { width: 20, right: 'OK' }),
    ['  ╭' + '─'.repeat(20) + '╮', '  │ ◆ Titulo' + ' '.repeat(9) + 'OK│', '  ╰' + '─'.repeat(20) + '╯'].join(
      '\n',
    ),
  );
  assert.equal(renderHeaderBox('X').split('\n')[0], '  ╭' + '─'.repeat(60) + '╮');

  // Titulo maior que a caixa nao pode quebrar o preenchimento (sem espacos negativos).
  const longBox = renderHeaderBox('um titulo bem longo', { width: 10 });
  assert.ok(longBox.includes('um titulo bem longo'));
  assert.equal(longBox.split('\n').length, 3);

  assert.equal(renderSection('resumo'), '  ◆ RESUMO\n  ' + '─'.repeat(60));
  assert.equal(renderSection('resumo', '!'), '  ! RESUMO\n  ' + '─'.repeat(60));
});

test('console-ui renderTable usa a largura real de emoji no cabecalho e nas linhas', () => {
  const table = renderTable(['A'], [['🚀']]);
  const [top, header, , row] = table.split('\n');
  assert.equal(top, '┌────┐');
  assert.equal(header, '│ A  │');
  assert.equal(row, '│ 🚀 │');

  const empty = renderTable(['AB'], []);
  assert.equal(empty.split('\n')[0], '┌────┐');
});

test('github lib parses remote URLs and splits repo correctly', () => {
  assert.equal(repoFromRemoteUrl('git@github.com:owner/repo.git'), 'owner/repo');
  assert.equal(repoFromRemoteUrl('https://github.com/owner/my-app'), 'owner/my-app');
  assert.equal(repoFromRemoteUrl('https://gitlab.com/owner/repo'), null);
  assert.equal(repoFromRemoteUrl(''), null);

  assert.deepEqual(splitRepo('org/repo-name'), { owner: 'org', name: 'repo-name' });
  assert.throws(() => splitRepo('invalid-format'), new RegExp('--repo precisa estar no formato owner/repo'));

  const mockExec = () => 'git@github.com:test-org/test-repo.git\n';
  assert.equal(detectRepoFromGit(process.cwd(), mockExec), 'test-org/test-repo');

  const failExec = () => {
    throw new Error('git error');
  };
  assert.equal(detectRepoFromGit(process.cwd(), failExec), null);

  assert.equal(resolveRepo({ repo: 'my-owner/my-repo' }), 'my-owner/my-repo');

  // GITHUB_REPOSITORY pode estar definida no ambiente (ex: GitHub Actions);
  // remove para validar o caminho de erro quando não há repo nem git.
  const savedGithubRepository = process.env.GITHUB_REPOSITORY;
  delete process.env.GITHUB_REPOSITORY;
  try {
    assert.throws(
      () => resolveRepo({ repo: null, cwd: '/non-existent', execFileSync: failExec }),
      /--repo ou GITHUB_REPOSITORY requerido/,
    );
  } finally {
    if (savedGithubRepository !== undefined) process.env.GITHUB_REPOSITORY = savedGithubRepository;
  }
});

test('policy lib validates policies, catches schema errors and handles state', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-policy-'));
  const validPolicy = {
    schemaVersion: 1,
    profile: 'strict-node',
    project: { surfaces: [{ type: 'node', root: '.', required: true }] },
    ci: {
      requiredChecks: ['Lint', 'Tests'],
      advisoryChecks: ['SonarCloud'],
      coverageRatchet: true,
      maxFileLines: 300,
    },
    bootstrap: {
      license: { enabled: true, type: 'MIT' },
      funding: { enabled: true, buyMeACoffee: 'user' },
      dependabot: { enabled: true },
      readme: { enabled: true, style: 'devandreotti' },
    },
    github: { copilotReview: true, branchProtection: true, requireConversationResolution: true },
    dockerImageDoctor: {
      enabled: 'auto',
      runWhen: 'docker-files-present',
      scriptPath: 'C:\\dummy.ps1',
      agentArgs: ['-Json'],
      interactiveAllowed: false,
      blockOn: ['Critical'],
      warnOn: ['High'],
      fallbackWhenUnavailable: 'static-advisory',
    },
    localValidation: {
      untrackedAllowlist: ['samples/**'],
      pytestBasetempPattern: '.pytest-tmp-qg',
    },
  };

  assert.deepEqual(validatePolicy(validPolicy), []);
  assert.equal(hasPolicyFiles(root), false);

  // Validação de erros
  const badPolicy = {
    schemaVersion: 2,
    profile: 123,
    project: { surfaces: 'not-an-array' },
    ci: { requiredChecks: [], coverageRatchet: 'yes', maxFileLines: -1 },
    bootstrap: {
      license: { enabled: 'yes', type: 'GPL' },
      funding: { enabled: 'yes', buyMeACoffee: 123 },
      dependabot: { enabled: 'yes' },
      readme: { enabled: 'yes', style: 'other' },
    },
    github: { copilotReview: 'yes', branchProtection: 1, requireConversationResolution: null },
    dockerImageDoctor: {
      enabled: 'invalid',
      runWhen: 'never',
      scriptPath: null,
      agentArgs: [],
      interactiveAllowed: true,
      blockOn: null,
      warnOn: null,
      fallbackWhenUnavailable: 'unknown',
    },
    localValidation: {
      untrackedAllowlist: ['', 123],
      pytestBasetempPattern: 123,
    },
  };

  const errs = validatePolicy(badPolicy);
  assert.ok(errs.length > 10);
  assert.ok(
    validatePolicy({ ...validPolicy, secretScan: { entropy: 'no' } }).includes(
      'secretScan.entropy precisa ser boolean',
    ),
  );
  assert.deepEqual(validatePolicy({ ...validPolicy, secretScan: { entropy: false } }), []);
  // ci.mutation e ci.testFirst (spec 012): opcionais, validados quando existem.
  const withCi = (ci) => validatePolicy({ ...validPolicy, ci: { ...validPolicy.ci, ...ci } });
  assert.deepEqual(withCi({ mutation: { mode: 'block', minScore: 70 }, testFirst: 'advisory' }), []);
  assert.deepEqual(withCi({ mutation: {}, testFirst: 'off' }), []);
  assert.deepEqual(withCi({ mutation: { mode: 'strict', minScore: 101, extra: 1 }, testFirst: 'on' }), [
    'ci.mutation: chave desconhecida extra',
    'ci.mutation.mode precisa ser advisory ou block',
    'ci.mutation.minScore precisa ser número entre 0 e 100',
    'ci.testFirst precisa ser off, advisory ou block',
  ]);
  assert.deepEqual(withCi({ mutation: [] }), ['ci.mutation precisa ser objeto { mode, minScore }']);
  assert.deepEqual(withCi({ mutation: { minScore: '60' } }), [
    'ci.mutation.minScore precisa ser número entre 0 e 100',
  ]);
  // ci.redCheck (spec 013): { mode, command? }, command com {junit}.
  assert.deepEqual(withCi({ redCheck: { mode: 'block' } }), []);
  assert.deepEqual(
    withCi({
      redCheck: { mode: 'advisory', command: 'npx vitest run {file} --reporter=junit --outputFile={junit}' },
    }),
    [],
  );
  for (const redCheck of [
    { mode: 'talvez' },
    { mode: 'block', extra: 1 },
    'block',
    [],
    { mode: 'advisory', command: 'npx vitest run {file}' },
  ]) {
    const errs = withCi({ redCheck });
    assert.ok(errs.length > 0, JSON.stringify(redCheck));
    assert.ok(
      errs.every((e) => e.startsWith('ci.redCheck')),
      errs.join(' | '),
    );
  }
  const badRules = validatePolicy({
    ...validPolicy,
    ci: { ...validPolicy.ci, prRules: [{ id: 'x', level: 'block', message: 'm', titlePattern: '(' }] },
  }).join('\n');
  assert.match(badRules, /ci\.prRules\[0\]\.level precisa ser warn ou fail/);
  assert.match(badRules, /ci\.prRules\[0\]\.titlePattern regex invalida/);

  fs.mkdirSync(path.join(root, '.quality-gate'), { recursive: true });
  fs.writeFileSync(path.join(root, '.quality-gate/policy.json'), JSON.stringify(badPolicy));
  assert.throws(() => loadPolicy(root), /Policy invalida/);

  fs.writeFileSync(path.join(root, '.quality-gate/policy.json'), JSON.stringify(validPolicy));
  fs.writeFileSync(path.join(root, '.quality-gate/policy.schema.json'), '{}');
  assert.equal(hasPolicyFiles(root), true);
  assert.deepEqual(loadPolicy(root), validPolicy);

  const hash1 = policyHash(validPolicy);
  const state = buildState({
    root,
    policy: validPolicy,
    checks: [{ name: 'check1', level: 'ok' }],
    summary: { ok: 1, warnings: 0, failures: 0 },
  });
  const statePath = writeState(root, state);
  assert.ok(fs.existsSync(statePath));
  assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).policyHash, hash1);
});

test('stryker pilot config fica restrito aos dois arquivos e nunca quebra o build', async () => {
  const { pathToFileURL } = require('node:url');
  const configPath = path.join(__dirname, '..', 'stryker.pilot.config.mjs');
  // Sem o modo PR: no job mutation este teste roda com QG_MUTATION_BASE/GROUP do próprio job.
  // A query única força avaliar a config de novo, já com o env limpo (cache de ESM).
  const saved = { base: process.env.QG_MUTATION_BASE, group: process.env.QG_MUTATION_GROUP };
  delete process.env.QG_MUTATION_BASE;
  delete process.env.QG_MUTATION_GROUP;
  let config;
  try {
    ({ default: config } = await import(`${pathToFileURL(configPath).href}?pilot=${Date.now()}`));
  } finally {
    if (saved.base !== undefined) process.env.QG_MUTATION_BASE = saved.base;
    if (saved.group !== undefined) process.env.QG_MUTATION_GROUP = saved.group;
  }

  assert.deepEqual(config.mutate, ['scripts/lib/diff-coverage.cjs', 'scripts/lib/console-ui.cjs']);
  assert.equal(config.thresholds.break, null);
  assert.equal(config.testRunner, 'command');
  assert.equal(config.coverageAnalysis, 'off');
});

test('policy deste repo liga redCheck e mutação em block e bate com o schema (FR-004)', () => {
  const root = path.join(__dirname, '..');
  const policy = JSON.parse(fs.readFileSync(path.join(root, '.quality-gate', 'policy.json'), 'utf8'));
  const schema = JSON.parse(fs.readFileSync(path.join(root, '.quality-gate', 'policy.schema.json'), 'utf8'));
  assert.equal(policy.ci.redCheck.mode, 'block');
  assert.equal(policy.ci.mutation.mode, 'block');
  assert.deepEqual(validatePolicy(policy), []);
  const ciSchema = schema.properties.ci;
  for (const key of Object.keys(policy.ci)) assert.ok(ciSchema.properties[key], `ci.${key} no schema`);
  const red = ciSchema.properties.redCheck;
  assert.equal(red.type, 'object');
  assert.equal(red.additionalProperties, false);
  assert.deepEqual(red.properties.mode.enum, ['off', 'advisory', 'block']);
  assert.equal(red.properties.mode.default, 'off');
  assert.equal(red.properties.command.type, 'string');
  for (const key of Object.keys(policy.ci.redCheck))
    assert.ok(red.properties[key], `ci.redCheck.${key} no schema`);
});
