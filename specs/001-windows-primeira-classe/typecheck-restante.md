# Typecheck: erros que sobram depois do @types/node

`npm run typecheck` (TypeScript 7.0.2, `types: ["node"]`): 876 erros na base, 133 depois desta frente. Todos ficam em arquivos de outras frentes (a regra da frente proíbe editar), então ficam para o integrador ou para uma frente própria. Quase todos são do modo JS do TypeScript 7: propriedade nova em `Error` (`err.code = ...`), objeto literal inferido pelo JSDoc e parâmetros opcionais sem `[nome]` no JSDoc.

## Por arquivo

```text
     27 scripts/ai-evals-gate.test.cjs
     12 scripts/ast-graph.test.cjs
     10 scripts/setup.test.cjs
     10 scripts/qg.test.cjs
     10 scripts/lib-metrics-history.test.cjs
      7 scripts/lockfile-new-deps.test.cjs
      6 scripts/pr-size.test.cjs
      6 scripts/ast-graph.cjs
      5 scripts/lib-local-ai-client.test.cjs
      4 scripts/pr-snapshot.test.cjs
      4 scripts/docker-gate.test.cjs
      3 scripts/setup.js
      3 scripts/qg.cjs
      3 scripts/lib/ast-parser.cjs
      2 scripts/secret-scan.test.cjs
      2 scripts/lib/html-theme.cjs
      2 scripts/docker-gate.cjs
      2 scripts/diff-coverage-gate.test.cjs
      2 scripts/ci-diagnose.cjs
      1 scripts/quality-gate.js
      1 scripts/metrics-snapshot.cjs
      1 scripts/lib/local-ai-client.cjs
      1 scripts/lib/base-branch.cjs
      1 scripts/lib-utilities.test.cjs
      1 scripts/init.cjs
      1 scripts/fleet.cjs
      1 scripts/fleet-github.e2e.test.cjs
      1 scripts/fleet-github.cjs
      1 scripts/dashboard-publish.test.cjs
      1 scripts/dashboard-publish.cjs
      1 scripts/commit-lint.test.cjs
      1 scripts/bootstrap-repo.cjs
```

## Erros em código de produção (sem testes)

```text
scripts/ast-graph.cjs(342,13): error TS2339: Property 'name' does not exist on type 'object'.
scripts/ast-graph.cjs(342,23): error TS2339: Property 'arity' does not exist on type 'object'.
scripts/ast-graph.cjs(342,34): error TS2339: Property 'kind' does not exist on type 'object'.
scripts/ast-graph.cjs(342,59): error TS2339: Property 'kind' does not exist on type 'object'.
scripts/ast-graph.cjs(343,29): error TS2339: Property 'name' does not exist on type 'object'.
scripts/ast-graph.cjs(343,39): error TS2339: Property 'arity' does not exist on type 'object'.
scripts/bootstrap-repo.cjs(76,78): error TS2769: No overload matches this call.
scripts/ci-diagnose.cjs(176,19): error TS2741: Property 'conclusion' is missing in type '{ job: null; category: string; action: string; confidence: string; reason: any; url: null; }' but required in t
scripts/ci-diagnose.cjs(186,19): error TS2741: Property 'conclusion' is missing in type '{ job: null; category: string; action: string; confidence: string; reason: any; url: null; }' but required in t
scripts/dashboard-publish.cjs(209,23): error TS2769: No overload matches this call.
scripts/docker-gate.cjs(259,14): error TS2339: Property 'reportPath' does not exist on type '{ status: string; reason: string; fallback: any; detection: any; command: any; } | { status: string; blocki
scripts/docker-gate.cjs(288,10): error TS2339: Property 'reportPath' does not exist on type '{ status: string; blocking: any; warnings: any; detection: { root: string; hasDocker: boolean; dockerfiles:
scripts/fleet-github.cjs(74,11): error TS2339: Property 'code' does not exist on type 'Error'.
scripts/fleet.cjs(42,9): error TS2339: Property 'code' does not exist on type 'Error'.
scripts/init.cjs(157,60): error TS2769: No overload matches this call.
scripts/lib/ast-parser.cjs(32,26): error TS2339: Property 'basedir' does not exist on type '{}'.
scripts/lib/ast-parser.cjs(248,32): error TS2741: Property 'parser' is missing in type '{}' but required in type '{ filename?: string; parser: { parseSync: Function; }; }'.
scripts/lib/ast-parser.cjs(360,5): error TS2353: Object literal may only specify known properties, and 'cjs' does not exist in type '{ ok: boolean; error: string; exports: object[]; imports: object[];
scripts/lib/base-branch.cjs(12,50): error TS2769: No overload matches this call.
scripts/lib/html-theme.cjs(49,57): error TS2769: No overload matches this call.
scripts/lib/html-theme.cjs(54,67): error TS2769: No overload matches this call.
scripts/lib/local-ai-client.cjs(162,73): error TS2741: Property 'body' is missing in type '{ apiKey: any; timeoutMs: number; }' but required in type '{ apiKey: any; body: any; timeoutMs: any; }'.
scripts/metrics-snapshot.cjs(55,29): error TS2739: Type '{ date: any; commit: any; coverage: any; }' is missing the following properties from type '{ codeScanningOpen: any; commit: any; coverage: any;
scripts/qg.cjs(414,21): error TS2362: The left-hand side of an arithmetic operation must be of type 'any', 'number', 'bigint' or an enum type.
scripts/qg.cjs(414,28): error TS2363: The right-hand side of an arithmetic operation must be of type 'any', 'number', 'bigint' or an enum type.
scripts/qg.cjs(415,18): error TS2365: Operator '<=' cannot be applied to types 'string | number' and 'number'.
scripts/quality-gate.js(155,13): error TS2339: Property 'code' does not exist on type 'Error'.
scripts/setup.js(247,19): error TS2339: Property 'statusCode' does not exist on type 'Error'.
scripts/setup.js(248,19): error TS2339: Property 'apiPath' does not exist on type 'Error'.
scripts/setup.js(249,19): error TS2339: Property 'response' does not exist on type 'Error'.
```
