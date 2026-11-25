// DOTIO 브랜드 모듈. interfaces.md 5번 계약: banner, tag, ok, fail, dim, useColor.
// plugin/scripts/lib/brand.mjs 와 같은 계약을 지킨다.

const ORANGE = [255, 91, 34]; // #FF5B22

const ART = [
  '██████╗  ██████╗ ████████╗██╗ ██████╗ ',
  '██╔══██╗██╔═══██╗╚══██╔══╝██║██╔═══██╗',
  '██║  ██║██║   ██║   ██║   ██║██║   ██║',
  '██║  ██║██║   ██║   ██║   ██║██║   ██║',
  '██████╔╝╚██████╔╝   ██║   ██║╚██████╔╝',
  '╚═════╝  ╚═════╝    ╚═╝   ╚═╝ ╚═════╝ ',
];

/** 색을 써도 되는지. NO_COLOR 가 있거나 TTY 가 아니면 false. */
export function useColor(env = process.env, stream = process.stdout) {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '' && env.FORCE_COLOR !== '0') return true;
  return Boolean(stream && stream.isTTY);
}

function rgb(level) {
  return ORANGE.map((v) => Math.max(0, Math.min(255, Math.round(v * level))));
}

function paint(text, level = 1) {
  const [r, g, b] = rgb(level);
  return `\x1b[38;2;${r};${g};${b}m${text}\x1b[0m`;
}

/** 배너 문자열. 색이 허용되면 #FF5B22, 아니면 글자만. */
export function banner(color = useColor()) {
  return ART.map((l) => (color ? paint(l) : l)).join('\n');
}

export const tag = (text) => `${useColor() ? paint('◆ DOTIO') : '◆ DOTIO'} ${text}`;
export const ok = (text) => `${useColor() ? paint('✓') : '✓'} ${text}`;
export const fail = (text) => `${useColor() ? paint('✗') : '✗'} ${text}`;
export const dim = (text) => (useColor() ? `\x1b[2m${text}\x1b[0m` : text);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 배너를 찍는다. TTY 이고 색이 허용되고 animate 가 true 일 때만
 * 밝기가 올라오는 효과(합계 600ms 이하)를 쓰고, 아니면 정적으로 한 번 찍는다.
 */
export async function printBanner(stream = process.stdout, { animate = true, env = process.env } = {}) {
  const color = useColor(env, stream);
  if (!(animate && color && stream.isTTY)) {
    stream.write(`${banner(color)}\n`);
    return;
  }
  const levels = [0.3, 0.5, 0.7, 0.85, 1];
  const frameMs = 100; // 5 x 100 = 500ms
  for (let i = 0; i < levels.length; i += 1) {
    if (i > 0) stream.write(`\x1b[${ART.length}A`);
    stream.write(`${ART.map((l) => paint(l, levels[i])).join('\n')}\n`);
    if (i < levels.length - 1) await sleep(frameMs);
  }
}

export const FRAME_COUNT_MAX_MS = 600;
