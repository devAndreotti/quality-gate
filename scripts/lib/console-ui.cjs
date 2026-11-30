// Pequeno kit de UI de console compartilhado (quality-gate.js e doctor.cjs), no mesmo
// estilo visual do wrapper PowerShell (QualityGate.ps1) — caixa com icone+titulo,
// secoes maiusculas com separador, colunas alinhadas por largura real do conteudo.
const ESC = String.fromCharCode(27);
const ANSI_PATTERN = new RegExp(`${ESC}\\[[0-9;]*m`, 'g');

function stripAnsi(value) {
  return String(value).replace(ANSI_PATTERN, '');
}

// Marcas de texto (✓ ✔ ✗ ✖) ocupam uma coluna, apesar de estarem no bloco Dingbats.
const NARROW_DINGBATS = new Set([0x2713, 0x2714, 0x2717, 0x2716]);

function displayWidth(value) {
  const str = stripAnsi(value);
  let width = 0;
  for (const char of str) {
    const codePoint = char.codePointAt(0);
    if (codePoint === 0xfe0f) continue;
    if (NARROW_DINGBATS.has(codePoint)) {
      width += 1;
      continue;
    }
    const isPictograph = codePoint >= 0x1f300 && codePoint <= 0x1faff;
    const isDingbat = codePoint >= 0x2600 && codePoint <= 0x27bf;
    const isMiscSymbolArrow = codePoint >= 0x2b00 && codePoint <= 0x2bff;
    if (isPictograph || isDingbat || isMiscSymbolArrow) {
      width += 2;
      continue;
    }
    width += 1;
  }
  return width;
}

function padEnd(value, width) {
  const str = String(value);
  const visible = displayWidth(str);
  return visible >= width ? str : str + ' '.repeat(width - visible);
}

function renderTable(headers, rows) {
  const widths = headers.map((header, index) =>
    Math.max(displayWidth(header), ...rows.map((line) => displayWidth(line[index]))),
  );
  const renderRow = (cells) => `│ ${cells.map((cell, index) => padEnd(cell, widths[index])).join(' │ ')} │`;
  const separator = (left, mid, right) => `${left}${widths.map((w) => '─'.repeat(w + 2)).join(mid)}${right}`;
  return [
    separator('┌', '┬', '┐'),
    renderRow(headers),
    separator('├', '┼', '┤'),
    ...rows.map(renderRow),
    separator('└', '┴', '┘'),
  ].join('\n');
}

function renderHeaderBox(title, { icon = '◆', right = '', width = 60 } = {}) {
  const left = ` ${icon} ${title}`;
  const pad = Math.max(1, width - displayWidth(left) - displayWidth(right));
  const line = left + ' '.repeat(pad) + right;
  const tailPad = Math.max(0, width - displayWidth(line));
  const filled = line + ' '.repeat(tailPad);
  return [`  ╭${'─'.repeat(width)}╮`, `  │${filled}│`, `  ╰${'─'.repeat(width)}╯`].join('\n');
}

function renderSection(title, icon = '◆') {
  return [`  ${icon} ${title.toUpperCase()}`, `  ${'─'.repeat(60)}`].join('\n');
}

// Cores ANSI: ligadas em TTY, desligadas com NO_COLOR, forçadas com FORCE_COLOR.
/**
 * @param {{ isTTY?: boolean }} [stream]
 * @param {Record<string, string|undefined>} [env]
 */
function colorEnabled(stream = process.stdout, env = process.env) {
  if (env.NO_COLOR) {
    return false;
  }
  if (env.FORCE_COLOR && env.FORCE_COLOR !== '0') {
    return true;
  }
  return Boolean(stream?.isTTY);
}

const CODES = {
  bold: 1,
  dim: 2,
  inverse: 7,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 97,
  gray: 90,
};

function palette(enabled) {
  const out = {};
  for (const [name, code] of Object.entries(CODES)) {
    out[name] = enabled ? (text) => `${ESC}[${code}m${text}${ESC}[0m` : (text) => String(text);
  }
  return out;
}

// Caixa de várias linhas; `paint` colore a moldura.
function renderBox(lines, { width = 62, paint = String } = {}) {
  const body = lines.map((line) => `  ${paint('│')}${padEnd(` ${line}`, width)}${paint('│')}`);
  return [`  ${paint(`╭${'─'.repeat(width)}╮`)}`, ...body, `  ${paint(`╰${'─'.repeat(width)}╯`)}`].join('\n');
}

// Texto à esquerda e à direita numa largura fixa.
function spread(left, right, width) {
  return left + ' '.repeat(Math.max(1, width - displayWidth(left) - displayWidth(right))) + right;
}

// Largura interna das molduras: acompanha o terminal (60 a 116), 60 fora de TTY; QG_WIDTH força.
function uiWidth(stream = process.stdout, env = process.env) {
  if (/^\d+$/.test(env.QG_WIDTH || '')) {
    return Math.max(40, Math.min(200, Number(env.QG_WIDTH)));
  }
  if (!stream?.isTTY || !stream.columns) {
    return 60;
  }
  return Math.max(60, Math.min(116, stream.columns - 6));
}

// Corta texto sem cor para caber na largura, com reticências.
function truncate(text, width) {
  const str = String(text);
  if (displayWidth(str) <= width) {
    return str;
  }
  let out = '';
  for (const char of str) {
    if (displayWidth(out + char) >= width) {
      break;
    }
    out += char;
  }
  return `${out}…`;
}

// Título de seção no estilo do winh: ◈ NOME na cor da categoria, texto à direita alinhado.
function heading(c, color, title, right, width) {
  return spread(` ${c[color]('◈')} ${c.bold(c[color](title.toUpperCase()))}`, right || '', width + 3);
}

// Barra de progresso para percentuais: verde a partir de 80, amarela a partir de 50, vermelha abaixo.
function bar(c, percent, size = 20) {
  const ratio = Math.max(0, Math.min(1, percent / 100));
  const full = Math.round(ratio * size);
  let color = 'red';
  if (percent >= 80) {
    color = 'green';
  } else if (percent >= 50) {
    color = 'yellow';
  }
  return c[color]('█'.repeat(full)) + c.gray('░'.repeat(size - full));
}

// Grade de atalhos do rodapé: [tecla] rótulo, em colunas.
function hotkeys(c, entries, width, columns = 4) {
  const cell = Math.floor(width / columns);
  const rows = [];
  for (let start = 0; start < entries.length; start += columns) {
    const cells = entries
      .slice(start, start + columns)
      .map(([key, label]) => padEnd(`${c.cyan('[')}${c.yellow(key)}${c.cyan(']')} ${label}`, cell));
    rows.push(` ${cells.join('').trimEnd()}`);
  }
  return rows.join('\n');
}

// Ícones Nerd Font só com QG_NERD=1 (fonte comum mostraria quadrados).
function nerdIcon(codePoint, env = process.env) {
  return env.QG_NERD === '1' ? `${String.fromCodePoint(codePoint)} ` : '';
}

module.exports = {
  bar,
  heading,
  hotkeys,
  nerdIcon,
  truncate,
  uiWidth,
  colorEnabled,
  displayWidth,
  padEnd,
  palette,
  renderBox,
  renderHeaderBox,
  renderSection,
  renderTable,
  spread,
  stripAnsi,
};
