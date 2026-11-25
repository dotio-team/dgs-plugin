// 줄 서식. 모든 출력은 ctx.out(줄) 을 거친다.
import { ok, fail, dim, tag } from './brand.mjs';

function width(s) {
  let w = 0;
  for (const ch of String(s).replace(/\x1b\[[0-9;]*m/g, '')) {
    const c = ch.codePointAt(0);
    w += (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xff60) ? 2 : 1;
  }
  return w;
}
export const padTo = (s, n) => s + ' '.repeat(Math.max(1, n - width(s)));

export const LABEL_W = 30;
export const okLine = (label, detail = '') => `  ${ok(padTo(label, LABEL_W))}${detail ? dim(detail) : ''}`;
export const failLine = (label, detail = '') => `  ${fail(padTo(label, LABEL_W))}${detail ? dim(detail) : ''}`;
export const noteLine = (label, detail = '') => `  ${dim('△')} ${padTo(label, LABEL_W)}${detail ? dim(detail) : ''}`;
export const hintLine = (text) => `      ${dim(text)}`;
export { tag, dim };
