// Claude Code 상태 표시줄용 배포 진행 줄. .dgs/deploy.json(deploy-watch.mjs 가 씀)만 읽는다.
//
// 상태 표시줄은 여러 줄을 찍을 수 있고, settings 의 statusLine.refreshInterval 로 1초마다 다시 그릴 수 있다.
// 연결 예시(statusline.mjs 안에서):
//
//   import { deployStatusLines } from './lib/deploy-status.mjs';
//   const lines = deployStatusLines(root, Date.now());
//   if (lines) { process.stdout.write(`${lines.join('\n')}\n`); return 0; }
//   // null 이면 원래 한 줄 상태를 그대로 찍는다.
//
// 반환
// - 진행 중: 한 줄 `▰▰▰▱▱▱▱▱▱▱ <단계> <경과>` (주황)
// - 검증 완료 뒤 10분: DGS 로고 6줄 + `배포 검증 완료 · dev · <총 시간>`
// - 실패: 어느 단계가 실패했는지 한 줄 (다음 지켜보기가 파일을 덮어쓸 때까지)
// - 그 밖(파일 없음, 10분 지남, 지켜보기가 멈춰 오래된 기록): null
import fs from 'node:fs';
import path from 'node:path';
import { readDeployState, formatDuration, totalMs } from './deploy.mjs';

export const ART = [
  '██████╗  ██████╗ ███████╗',
  '██╔══██╗██╔════╝ ██╔════╝',
  '██║  ██║██║  ███╗███████╗',
  '██║  ██║██║   ██║╚════██║',
  '██████╔╝╚██████╔╝███████║',
  '╚═════╝  ╚═════╝ ╚══════╝',
];
export const SHOW_VERIFIED_MS = 30 * 60 * 1000; // 이 시간 안에 끝난 검증만 등장 연출을 한다
/** 등장 연출 프레임(처음 보인 때부터 초 단위). 상태 표시줄은 1초마다 다시 그려진다. */
export const INTRO = [
  { level: 0.35 },
  { level: 1, sweep: 0.5 },
  { level: 1 },
  { white: true },
  { level: 1 },
  { white: true },
  { level: 1, text: true },
  { level: 1, text: true },
  { level: 1, text: true },
];
export const SUMMARY_MS = 30 * 1000; // 연출 뒤 한 줄 요약을 남겨 두는 시간
/** 끝나지 않은 기록이 이보다 오래 갱신되지 않으면 지켜보기가 멈춘 것으로 보고 숨긴다. */
export const STALE_MS = 5 * 60 * 1000;
const BAR = 10;

const ORANGE = '\x1b[38;2;255;91;34m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

function defaultColor(env = process.env) {
  return !(env.NO_COLOR !== undefined && env.NO_COLOR !== '');
}

/** 상태 하나 -> 줄들. 파일을 읽지 않는 순수 함수(시험용). */
export function linesForState(state, now, { color = defaultColor(), shownAt } = {}) {
  if (!state || !Array.isArray(state.stages)) return null;
  const paint = (code, s) => (color ? `${code}${s}${RESET}` : s);
  const age = now - Date.parse(state.updatedAt || 0);

  if (state.result === 'verified') {
    const fin = Date.parse(state.finishedAt || state.updatedAt);
    if (!Number.isFinite(fin) || now < fin - 60000) return null;
    const shown = Number.isFinite(shownAt) ? shownAt : now;
    if (!Number.isFinite(shownAt) && now - fin > SHOW_VERIFIED_MS) return null;
    const total = totalMs(state, now);
    const done = `${paint(ORANGE + BOLD, '배포 검증 완료')} ${paint(DIM, `· dev · ${Number.isFinite(total) ? formatDuration(total) : ''}`.trim())}`;
    const sec = Math.floor((now - shown) / 1000);
    if (sec < 0) return null;
    if (sec < INTRO.length) {
      const f = INTRO[sec];
      const tone = (t) => (f.white ? '\x1b[38;2;255;255;255m' : `\x1b[38;2;${[255, 91, 34].map((v) => Math.round(v * t)).join(';')}m`);
      const art = ART.map((l) => {
        if (!color) return l;
        if (f.sweep) {
          const cut = Math.round(l.length * f.sweep);
          return `${tone(1)}${BOLD}${l.slice(0, cut)}${RESET}${tone(0.35)}${l.slice(cut)}${RESET}`;
        }
        return `${tone(f.level ?? 1)}${BOLD}${l}${RESET}`;
      });
      return f.text ? [...art, done] : art;
    }
    if (now - shown < INTRO.length * 1000 + SUMMARY_MS) return [`${paint(ORANGE + BOLD, '✓')} ${done}`];
    return null;
  }
  if (state.result === 'failed') {
    const f = state.stages.find((s) => s.status === 'fail') || { label: '배포' };
    return [`${paint(ORANGE + BOLD, `✗ DGS ${f.label} 실패`)}${f.detail ? ` ${paint(DIM, `· ${f.detail}`)}` : ''}`];
  }
  if (state.result === 'skipped') return null;
  if (!Number.isFinite(age) || age > STALE_MS) return null;

  const done = state.stages.filter((s) => s.status === 'ok' || s.status === 'skip').length;
  const cur = state.stages.find((s) => s.status === 'run') || state.stages.find((s) => s.status === 'wait');
  const half = cur && cur.status === 'run' ? 0.5 : 0;
  const filled = Math.max(0, Math.min(BAR, Math.round(((done + half) / state.stages.length) * BAR)));
  const bar = '▰'.repeat(filled) + '▱'.repeat(BAR - filled);
  const label = cur ? (cur.status === 'wait' && cur.detail ? `${cur.label} ${cur.detail.split(' (')[0]}` : cur.label) : '확인 중';
  const since = cur && Date.parse(cur.startedAt);
  const elapsed = Number.isFinite(since) ? ` ${formatDuration(now - since)}` : '';
  return [paint(ORANGE, `${bar} ${label}${elapsed}`)];
}

/** 상태 표시줄 줄 배열, 보여 줄 것이 없으면 null */
export function deployStatusLines(root, now = Date.now(), opts = {}) {
  const state = readDeployState(root);
  let shownAt;
  if (state && state.result === 'verified') {
    // 등장 연출은 처음 화면에 그려진 순간부터 한 번만 한다. 그 시각을 기록해 둔다.
    const file = path.join(root, '.dgs', 'deploy-shown.json');
    const key = `${state.pr}:${state.finishedAt || state.updatedAt}`;
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    if (rec && rec.key === key) shownAt = rec.shownAt;
    else {
      const fin = Date.parse(state.finishedAt || state.updatedAt);
      if (Number.isFinite(fin) && now - fin <= SHOW_VERIFIED_MS) {
        shownAt = now;
        try { fs.writeFileSync(file, JSON.stringify({ key, shownAt })); } catch {}
      }
    }
  }
  return linesForState(state, now, { ...opts, shownAt });
}
