const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  buildSetupPlan,
  copilotRulesetBody,
  configureSonarProperties,
  detectRepoFromRemote,
  formatGitHubApiError,
  ghAPI,
  parseApiBody,
  parseArgs,
  runSetup,
} = require('./setup.js');

test('parseApiBody: empty body is {}, JSON is parsed, invalid JSON keeps the raw text', () => {
  assert.deepEqual(parseApiBody(''), {});
  assert.deepEqual(parseApiBody('{"message":"ok"}'), { message: 'ok' });
  assert.deepEqual(parseApiBody('<html>502</html>'), { raw: '<html>502</html>' });
});

// Troca https.request por um fake que entrega a resposta ao callback: exercita o caminho real de ghAPI.
async function ghAPIWithFakeResponse(statusCode, bodyText) {
  const https = require('node:https');
  const { EventEmitter } = require('node:events');
  const original = https.request;
  https.request = /** @type {any} */ (
    (_opts, onResponse) => {
      /** @type {any} */
      const req = new EventEmitter();
      req.setTimeout = () => {};
      req.write = () => {};
      req.destroy = () => {};
      req.end = () => {
        /** @type {any} */
        const res = new EventEmitter();
        res.statusCode = statusCode;
        onResponse(res);
        res.emit('data', bodyText);
        res.emit('end');
      };
      return req;
    }
  );
  try {
    return await ghAPI('GET', '/repos/devAndreotti/quality-gate', null, { token: 'test-token' });
  } finally {
    https.request = original;
  }
}

test('ghAPI resolves the parsed JSON body on success', async () => {
  const r = await ghAPIWithFakeResponse(200, '{"full_name":"devAndreotti/quality-gate"}');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { full_name: 'devAndreotti/quality-gate' });
});

test('ghAPI rejects with the raw text when the error body is not JSON', async () => {
  await assert.rejects(ghAPIWithFakeResponse(502, '<html>bad gateway</html>'), (/** @type {any} */ err) => {
    assert.equal(err.statusCode, 502);
    assert.deepEqual(err.response, { raw: '<html>bad gateway</html>' });
    return true;
  });
});

function tempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qg-setup-'));
}

test('parseArgs supports v1 setup flags', () => {
  const args = parseArgs([
    '--dry-run',
    '--skip-sonar',
    '--skip-bootstrap',
    '--sonar-org=my-org',
    '--repo=owner/repo',
    '--default-branch=trunk',
  ]);

  assert.equal(args.dryRun, true);
  assert.equal(args.skipSonar, true);
  assert.equal(args.skipBootstrap, true);
  assert.equal(args.sonarOrg, 'my-org');
  assert.equal(args.repo, 'owner/repo');
  assert.equal(args.defaultBranch, 'trunk');
});

test('parseArgs reads sonar token only from QG_SONAR_TOKEN env var, never from argv', () => {
  const previous = process.env.QG_SONAR_TOKEN;
  try {
    process.env.QG_SONAR_TOKEN = 'from-env';
    // --sonar-token= não deve mais existir: argumentos de processo ficam visiveis em
    // claro pra qualquer observador local pela duracao da execucao (ps, logs de
    // criacao de processo). Ver QualityGate.ps1 (setup: usa $env:QG_SONAR_TOKEN).
    const args = parseArgs(['--sonar-token=leaked-via-argv']);
    assert.equal(args.sonarToken, 'from-env');

    delete process.env.QG_SONAR_TOKEN;
    const argsWithoutEnv = parseArgs(['--sonar-token=leaked-via-argv']);
    assert.equal(argsWithoutEnv.sonarToken, null);
  } finally {
    if (previous === undefined) delete process.env.QG_SONAR_TOKEN;
    else process.env.QG_SONAR_TOKEN = previous;
  }
});

test('detectRepoFromRemote supports https and ssh remotes', () => {
  assert.deepEqual(detectRepoFromRemote('https://github.com/devAndreotti/quality-gate.git'), {
    owner: 'devAndreotti',
    repo: 'quality-gate',
  });
  assert.deepEqual(detectRepoFromRemote('git@github.com:devAndreotti/quality-gate.git'), {
    owner: 'devAndreotti',
    repo: 'quality-gate',
  });
});

test('configureSonarProperties replaces placeholders idempotently', () => {
  const project = tempProject();
  const sonarPath = path.join(project, 'sonar-project.properties');
  fs.writeFileSync(
    sonarPath,
    [
      'sonar.projectKey=YOUR_ORG_YOUR_REPO',
      'sonar.organization=YOUR_ORG',
      'sonar.projectName=YOUR_REPO',
      '',
    ].join('\n'),
  );

  const first = configureSonarProperties({
    projectRoot: project,
    owner: 'devAndreotti',
    repo: 'quality-gate',
    sonarOrg: 'devAndreotti',
    dryRun: false,
  });
  const second = configureSonarProperties({
    projectRoot: project,
    owner: 'devAndreotti',
    repo: 'quality-gate',
    sonarOrg: 'devAndreotti',
    dryRun: false,
  });

  const text = fs.readFileSync(sonarPath, 'utf8');
  assert.equal(first.status, 'updated');
  assert.equal(second.status, 'ok');
  assert.match(text, /sonar.projectKey=devAndreotti_quality-gate/);
  assert.match(text, /sonar.organization=devAndreotti/);
  assert.match(text, /sonar.projectName=quality-gate/);
});

test('buildSetupPlan dry-run is offline and does not require GITHUB_TOKEN', () => {
  const plan = buildSetupPlan({
    args: { dryRun: true, skipBootstrap: true, skipSonar: true, repo: 'owner/repo', defaultBranch: 'trunk' },
    projectRoot: tempProject(),
    env: {},
  });

  assert.equal(plan.repo.owner, 'owner');
  assert.equal(plan.defaultBranch, 'trunk');
  assert.equal(plan.requiresGitHubToken, false);
  assert.ok(plan.steps.some((step) => step.name === 'branch-protection'));
});

test('copilot ruleset body uses only currently accepted pull request parameters', () => {
  const body = copilotRulesetBody();
  const parameters = body.rules[0].parameters;

  assert.equal(body.name, 'quality-gate-pr-policy');
  assert.equal(parameters.automatic_copilot_code_review_enabled, undefined);
  assert.equal(parameters.review_new_pushes, undefined);
  assert.equal(parameters.review_draft_pull_requests, undefined);
  assert.equal(parameters.required_review_thread_resolution, false);
});

test('formatGitHubApiError includes validation details', () => {
  const message = formatGitHubApiError(
    422,
    {
      message: 'Validation Failed',
      errors: ['Unexpected parameter `automatic_copilot_code_review_enabled`'],
    },
    '/repos/owner/repo/rulesets',
  );

  assert.match(message, /GitHub API 422/);
  assert.match(message, /\/repos\/owner\/repo\/rulesets/);
  assert.match(message, /Unexpected parameter/);
});

test('formatGitHubApiError sanitizes response text for logs', () => {
  const message = formatGitHubApiError(
    422,
    {
      message: 'Validation Failed\nsecond line',
      errors: [{ message: 'bad\r\nvalue', field: 'name' }],
    },
    '/repos/owner/repo/rulesets',
  );

  assert.doesNotMatch(message, /[\r\n]/);
  assert.match(message, /Validation Failed second line/);
  assert.match(message, /bad value/);
});

test('runSetup uses default branch from GitHub metadata and never shell-quotes secrets', async () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(project, '.github', 'workflows'), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, 'baseline.json'), path.join(project, 'scripts', 'baseline.json'));
  fs.writeFileSync(
    path.join(project, 'sonar-project.properties'),
    'sonar.projectKey=YOUR_ORG_YOUR_REPO\nsonar.organization=YOUR_ORG\nsonar.projectName=YOUR_REPO\n',
  );
  fs.writeFileSync(path.join(project, '.github', 'workflows', 'quality-gate.yml'), 'name: Quality Gate\n');

  const apiCalls = [];
  const ghApi = async (method, apiPath, body) => {
    apiCalls.push({ method, apiPath, body });
    if (method === 'GET' && apiPath === '/user') return { body: { login: 'me' } };
    if (method === 'GET' && apiPath === '/repos/owner/repo') return { body: { default_branch: 'trunk' } };
    if (method === 'GET' && apiPath === '/repos/owner/repo/rulesets') return { body: [] };
    if (method === 'POST' && apiPath === '/repos/owner/repo/rulesets')
      return { body: { id: 1 }, status: 201 };
    if (method === 'PUT' && apiPath === '/repos/owner/repo/branches/trunk/protection')
      return { body: {}, status: 200 };
    throw new Error(`unexpected API ${method} ${apiPath}`);
  };
  const secretCalls = [];

  const result = await runSetup({
    args: {
      repo: 'owner/repo',
      sonarOrg: 'owner',
      sonarToken: 'tok" with spaces',
      skipBootstrap: true,
      dryRun: false,
    },
    projectRoot: project,
    env: { GITHUB_TOKEN: 'token' },
    ghApi,
    setSecret: async (name, value) => secretCalls.push({ name, value }),
  });

  assert.equal(result.defaultBranch, 'trunk');
  assert.equal(secretCalls[0].value, 'tok" with spaces');
  assert.ok(apiCalls.some((call) => call.apiPath === '/repos/owner/repo/branches/trunk/protection'));
});

test('runSetup URL-encodes default branch names in GitHub API paths', async () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(project, '.github', 'workflows'), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, 'baseline.json'), path.join(project, 'scripts', 'baseline.json'));
  fs.writeFileSync(path.join(project, 'sonar-project.properties'), 'sonar.projectKey=YOUR_ORG_YOUR_REPO\n');
  fs.writeFileSync(path.join(project, '.github', 'workflows', 'quality-gate.yml'), 'name: Quality Gate\n');

  const apiCalls = [];
  const ghApi = async (method, apiPath, body) => {
    apiCalls.push({ method, apiPath, body });
    if (method === 'GET' && apiPath === '/user') return { body: { login: 'me' } };
    if (method === 'GET' && apiPath === '/repos/owner/repo')
      return { body: { default_branch: 'release/2026.05' } };
    if (method === 'GET' && apiPath === '/repos/owner/repo/rulesets') return { body: [] };
    if (method === 'POST' && apiPath === '/repos/owner/repo/rulesets')
      return { body: { id: 1 }, status: 201 };
    if (method === 'PUT' && apiPath === '/repos/owner/repo/branches/release%2F2026.05/protection')
      return { body: {}, status: 200 };
    throw new Error(`unexpected API ${method} ${apiPath}`);
  };

  const result = await runSetup({
    args: {
      repo: 'owner/repo',
      skipSonar: true,
      skipBootstrap: true,
      dryRun: false,
    },
    projectRoot: project,
    env: { GITHUB_TOKEN: 'token' },
    ghApi,
    setSecret: async () => {},
  });

  assert.equal(result.defaultBranch, 'release/2026.05');
  assert.ok(
    apiCalls.some((call) => call.apiPath === '/repos/owner/repo/branches/release%2F2026.05/protection'),
  );
});

test('runSetup skips branch protection with actionable detail when default branch is not pushed', async () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(project, '.github', 'workflows'), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, 'baseline.json'), path.join(project, 'scripts', 'baseline.json'));
  fs.writeFileSync(path.join(project, 'sonar-project.properties'), 'sonar.projectKey=YOUR_ORG_YOUR_REPO\n');
  fs.writeFileSync(path.join(project, '.github', 'workflows', 'quality-gate.yml'), 'name: Quality Gate\n');

  const ghApi = async (method, apiPath) => {
    if (method === 'GET' && apiPath === '/user') return { body: { login: 'me' } };
    if (method === 'GET' && apiPath === '/repos/owner/repo') return { body: { default_branch: 'main' } };
    if (method === 'GET' && apiPath === '/repos/owner/repo/rulesets') return { body: [] };
    if (method === 'POST' && apiPath === '/repos/owner/repo/rulesets')
      return { body: { id: 1 }, status: 201 };
    if (method === 'PUT' && apiPath === '/repos/owner/repo/branches/main/protection') {
      throw Object.assign(
        new Error('GitHub API 404 /repos/owner/repo/branches/main/protection: Branch not found'),
        { statusCode: 404, apiPath },
      );
    }
    throw new Error(`unexpected API ${method} ${apiPath}`);
  };

  const result = await runSetup({
    args: {
      repo: 'owner/repo',
      skipSonar: true,
      skipBootstrap: true,
      dryRun: false,
    },
    projectRoot: project,
    env: { GITHUB_TOKEN: 'token' },
    ghApi,
    setSecret: async () => {},
  });

  const branchProtection = result.steps.find((step) => step.name === 'branch-protection');
  assert.equal(branchProtection.status, 'skipped');
  assert.match(branchProtection.detail, /push it first/);
});

test('ghAPI configures an HTTPS request timeout', () => {
  const setupText = fs.readFileSync(path.resolve(__dirname, 'setup.js'), 'utf8');

  assert.match(setupText, /req\.setTimeout\(/);
});

test('runSetup sem token ou com --skip-github faz só o local e pula o remoto sem falhar', async () => {
  const project = tempProject();
  fs.writeFileSync(path.join(project, 'sonar-project.properties'), 'sonar.projectKey=x\n');
  const ghApi = async () => {
    throw new Error('não devia chamar a API');
  };
  for (const [args, env, reason] of /** @type {Array<[any, any, RegExp]>} */ ([
    [{ repo: 'owner/repo', skipBootstrap: true }, {}, /sem GITHUB_TOKEN/],
    [{ repo: 'owner/repo', skipBootstrap: true, skipGithub: true }, { GITHUB_TOKEN: 't' }, /--skip-github/],
  ])) {
    const result = await runSetup({ args, projectRoot: project, env, ghApi });
    const remote = result.steps.filter((step) =>
      ['sonar-secret', 'pr-ruleset', 'branch-protection'].includes(step.name),
    );
    assert.deepEqual(
      remote.map((step) => step.status),
      ['skipped', 'skipped', 'skipped'],
    );
    assert.match(remote[0].detail, reason);
    assert.match(result.steps.find((step) => step.name === 'sonar-properties').status, /^(updated|ok)$/);
  }
  assert.equal(parseArgs(['--skip-github']).skipGithub, true);
});
