// CSS das páginas HTML do gate (painel do projeto e frota): tema escuro e claro, cartões e chips.
const PAGE_CSS = `  :root { color-scheme: dark light; --bg: #0d1117; --panel: #161b22; --line: #30363d; --fg: #e6edf3; --muted: #8b949e;
    --accent: #39c5cf; --ok: #3fb950; --fail: #f85149; --warn: #d29922; --other: #8b949e; }
  @media (prefers-color-scheme: light) { :root { --bg: #f6f8fa; --panel: #ffffff; --line: #d0d7de; --fg: #1f2328;
    --muted: #59636e; --accent: #0969da; --ok: #1a7f37; --fail: #cf222e; --warn: #9a6700; --other: #59636e; } }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 16px 48px; font: 15px/1.5 ui-sans-serif, system-ui, sans-serif; color: var(--fg); background: var(--bg); }
  main { max-width: 960px; margin: 0 auto; }
  header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 20px; }
  h1 { font-size: 1.5em; margin: 0; }
  h1 span { color: var(--accent); }
  .where { font-family: ui-monospace, monospace; }
  .where b { color: var(--ok); font-weight: 600; } .where i { color: var(--warn); font-style: normal; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .card, section { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
  .card { border-top: 3px solid var(--other); }
  .card.ok { border-top-color: var(--ok); } .card.fail { border-top-color: var(--fail); } .card.running { border-top-color: var(--warn); }
  .card-title { font-size: .8em; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
  .card-value { font-size: 1.8em; font-weight: 700; }
  .card.ok .card-value { color: var(--ok); } .card.fail .card-value { color: var(--fail); } .card.running .card-value { color: var(--warn); }
  section { margin-bottom: 16px; overflow-x: auto; }
  h2 { font-size: .85em; text-transform: uppercase; letter-spacing: .06em; color: var(--accent); margin: 0 0 10px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); }
  th { font-size: .8em; color: var(--muted); font-weight: 600; }
  td.num { font-family: ui-monospace, monospace; }
  a { color: var(--accent); }
  .chip { display: inline-block; padding: 1px 10px; border-radius: 999px; font-size: .8em; font-weight: 600; border: 1px solid currentColor; white-space: nowrap; }
  .ok { color: var(--ok); } .fail { color: var(--fail); } .running, .warn { color: var(--warn); } .other, .muted { color: var(--muted); }
  tr.ok, tr.fail, tr.running, tr.other { color: var(--fg); }
  td:first-child { white-space: nowrap; }
  .pr-title { font-weight: 600; margin-top: 0; }
  .blockers { margin: 0; padding-left: 20px; color: var(--warn); }
  .cards.tools { margin-bottom: 0; }
  .details { margin: 8px 0 0; padding-left: 18px; font-size: .85em; } .details li.ok { color: var(--muted); }
  footer { color: var(--muted); font-size: .85em; text-align: center; }
`;

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Recusa gravar HTML dentro de um repo git num caminho que o git não ignora: o painel
// mostra estado local (e a frota, outros repos) e não pode acabar num commit.
function assertNotTracked(file, exec = childProcess.execFileSync) {
  let dir = path.dirname(path.resolve(file));
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  /** @type {import('node:child_process').ExecFileSyncOptions} */
  const options = { cwd: dir, stdio: 'ignore' };
  try {
    // git do PATH, comando fixo, como no resto do gate (lib/github.cjs); caminho absoluto depois de --.
    exec('git', ['rev-parse', '--is-inside-work-tree'], options); // NOSONAR
  } catch {
    return;
  }
  try {
    exec('git', ['check-ignore', '-q', '--', path.resolve(file)], options); // NOSONAR
  } catch {
    throw new Error(
      `${path.resolve(file)} fica num repo git e não está no .gitignore; grave em .quality-gate/reports/ ou fora do repo`,
    );
  }
}

module.exports = { PAGE_CSS, assertNotTracked };
