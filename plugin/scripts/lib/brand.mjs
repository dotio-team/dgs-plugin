const ORANGE = '\x1b[38;2;255;91;34m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

const LOGO = [
  '██████╗  ██████╗ ████████╗██╗ ██████╗ ',
  '██╔══██╗██╔═══██╗╚══██╔══╝██║██╔═══██╗',
  '██║  ██║██║   ██║   ██║   ██║██║   ██║',
  '██║  ██║██║   ██║   ██║   ██║██║   ██║',
  '██████╔╝╚██████╔╝   ██║   ██║╚██████╔╝',
  '╚═════╝  ╚═════╝    ╚═╝   ╚═╝ ╚═════╝ ',
];

export function useColor() {
  const env = process.env;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '' && env.FORCE_COLOR !== '0') return true;
  return Boolean(process.stdout && process.stdout.isTTY);
}

function paint(code, text) {
  return useColor() ? `${code}${text}${RESET}` : text;
}

export function banner() {
  const logo = LOGO.map((line) => paint(ORANGE, line)).join('\n');
  return `${logo}\n${paint(BOLD, 'Dotio Guardrail System')}`;
}

export function tag(text) {
  return `${paint(ORANGE + BOLD, '◆ DOTIO')} ${text}`;
}

export function ok(text) {
  return `  ${paint(ORANGE, '✓')} ${text}`;
}

export function fail(text) {
  return `  ${paint(ORANGE + BOLD, '✗')} ${paint(BOLD, text)}`;
}

export function dim(text) {
  return paint(DIM, text);
}
