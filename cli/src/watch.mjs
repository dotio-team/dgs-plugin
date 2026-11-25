// dgs watch: PR 이 판정, 병합, dev 배포, 배포 검증을 거치는 모습을 터미널에 그린다.
// 실제 자료는 plugin/scripts/lib/deploy.mjs 로 GitHub 에서 읽는다(저장소에서 실행할 때).
// 그 파일이 없으면(npm 으로만 설치한 경우) deploy-watch.mjs 가 쓰는 .dgs/deploy.json 을 읽는다.
// 이 파일은 plugin 쪽 모듈 없이도 그릴 수 있게 렌더링에 필요한 것을 스스로 가진다.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { useColor } from './brand.mjs';

export const ART = [
  '██████╗  ██████╗ ███████╗',
  '██╔══██╗██╔════╝ ██╔════╝',
  '██║  ██║██║  ███╗███████╗',
  '██║  ██║██║   ██║╚════██║',
  '██████╔╝╚██████╔╝███████║',
  '╚═════╝  ╚═════╝ ╚══════╝',
];
const O = [255, 91, 34];
const SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
const R = '\x1b[0m';
const DIM = '\x1b[2m';
const BOLD = '\x1b[1m';
const HIDE = '\x1b[?25l';
const SHOW = '\x1b[?25h';
const FINAL = ['verified', 'failed', 'skipped'];
const WORD = { wait: '대기', run: '진행 중', ok: '완료', fail: '실패', skip: '건너뜀' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ms = (iso) => (iso ? Date.parse(iso) : NaN);

export function formatDuration(v) {
  if (!Number.isFinite(v) || v < 0) v = 0;
  const s = Math.floor(v / 1000);
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 ${String(s % 60).padStart(2, '0')}초`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 ${m % 60}분`;
  return `${Math.floor(h / 24)}일 ${h % 24}시간`;
}

function totalOf(state, now) {
  const start = ms(state.startedAt) || Math.min(...(state.stages || []).map((s) => ms(s.startedAt)).filter(Number.isFinite));
  const end = ms(state.finishedAt) || now;
  return Number.isFinite(start) ? end - start : NaN;
}

const terminal = (st) => st.status === 'ok' || st.status === 'fail' || st.status === 'skip';

/**
 * 화면 그리기. TTY 이면 스피너와 로고 효과, 아니면 바뀐 것만 한 줄씩.
 * update(state) 를 여러 번 부르고, 끝나면 finish(state).
 */
export class WatchRenderer {
  constructor({ stream = process.stdout, env = process.env, animate, now = () => Date.now() } = {}) {
    this.stream = stream;
    this.color = useColor(env, stream);
    this.animate = animate !== undefined ? animate : Boolean(stream.isTTY);
    this.now = now;
    this.state = null;
    this.printed = 0; // 앞에서부터 확정해 찍은 단계 수(TTY)
    this.seen = new Map(); // 단계 id -> "status|detail" (TTY 아닐 때)
    this.frame = 0;
    this.live = false;
    this.headerDone = false;
  }

  paint(text, level = 1, bold = false) {
    if (!this.color) return text;
    const [r, g, b] = O.map((v) => Math.round(v * level));
    return `\x1b[38;2;${r};${g};${b}m${bold ? BOLD : ''}${text}${R}`;
  }

  dim(text) { return this.color ? `${DIM}${text}${R}` : text; }

  write(s) { this.stream.write(s); }

  line(s = '') {
    if (this.live) { this.write('\r\x1b[K'); this.live = false; }
    this.write(`${s}\n`);
  }

  header(state) {
    if (this.headerDone) return;
    this.headerDone = true;
    if (this.animate) this.write(HIDE);
    const where = [state.repo ? state.repo.split('/').pop() : null, `PR #${state.pr}`].filter(Boolean).join(' · ');
    this.line('');
    this.line(` ${this.paint('◆ DOTIO DGS', 1, true)}  ${this.dim(`${where}${state.title ? ` "${state.title}"` : ''}`)}`);
    this.line('');
  }

  stageDone(st) {
    const took = st.status === 'ok' && st.id !== 'merge' && ms(st.endedAt) > ms(st.startedAt) ? formatDuration(ms(st.endedAt) - ms(st.startedAt)) : '';
    const tail = [st.detail, took].filter(Boolean).join(' · ');
    if (st.status === 'ok') return ` ${this.paint('✓')} ${st.label}${tail ? ` ${this.dim(tail)}` : ''}`;
    if (st.status === 'fail') return ` ${this.paint('✗', 1, true)} ${st.label} 실패${tail ? ` ${this.dim(tail)}` : ''}`;
    return ` ${this.dim(`- ${st.label} 건너뜀${tail ? ` · ${tail}` : ''}`)}`;
  }

  /** TTY 아닐 때: 바뀐 단계만 한 줄씩 */
  plainLines(state) {
    const out = [];
    for (const st of state.stages) {
      const key = `${st.status}|${st.detail || ''}`;
      if (this.seen.get(st.id) === key) continue;
      this.seen.set(st.id, key);
      if (terminal(st)) out.push(this.stageDone(st));
      else out.push(` ${st.status === 'run' ? this.paint('▶') : this.dim('·')} ${st.label} ${WORD[st.status]}${st.detail ? ` ${this.dim(st.detail)}` : ''}`);
    }
    return out;
  }

  update(state) {
    this.state = state;
    this.header(state);
    if (!this.animate) { for (const l of this.plainLines(state)) this.line(l); return; }
    while (this.printed < state.stages.length && terminal(state.stages[this.printed])) {
      this.line(this.stageDone(state.stages[this.printed]));
      this.printed += 1;
    }
    this.tick();
  }

  /** TTY: 진행 중인 단계 한 줄을 다시 그린다(80ms 마다) */
  tick() {
    if (!this.animate || !this.state) return;
    const st = this.state.stages[this.printed];
    if (!st) return;
    const since = ms(st.startedAt);
    const el = Number.isFinite(since) ? ` ${this.dim(formatDuration(this.now() - since))}` : '';
    const sp = st.status === 'run' ? this.paint(SPIN[this.frame % SPIN.length]) : this.paint('◌', 0.55 + 0.45 * Math.abs(Math.sin(this.frame / 6)));
    this.frame += 1;
    const word = st.status === 'run' ? '' : ` ${WORD[st.status]}`;
    this.write(`\r ${sp} ${st.label}${word}${st.detail ? ` ${this.dim(st.detail)}` : ''}${el}\x1b[K`);
    this.live = true;
  }

  async logo() {
    if (!(this.animate && this.color)) { for (const l of ART) this.line(` ${this.paint(l, 1, true)}`); return; }
    const W = ART[0].length;
    for (let i = 0; i < ART.length; i += 1) this.write('\n');
    for (let c = 0; c <= W + 8; c += 2) {
      this.write(`\x1b[${ART.length}A`);
      for (const l of ART) {
        let s = ' ';
        for (let k = 0; k < W; k += 1) {
          const d = c - k;
          s += d < 0 ? ' ' : this.paint(l[k], Math.min(1, 0.25 + d / 8));
        }
        this.write(`${s}\x1b[K\n`);
      }
      await sleep(28);
    }
    for (const lv of [0.6, 1, 0.75, 1]) {
      this.write(`\x1b[${ART.length}A`);
      for (const l of ART) this.write(` ${this.paint(l, lv, true)}\x1b[K\n`);
      await sleep(90);
    }
  }

  async finish(state) {
    this.update(state);
    if (this.live) { this.write('\r\x1b[K'); this.live = false; }
    const total = totalOf(state, this.now());
    const took = Number.isFinite(total) ? `총 ${formatDuration(total)}` : '';
    this.line('');
    if (state.result === 'verified') {
      await this.logo();
      this.line('');
      this.line(` ${this.paint('배포 검증 완료', 1, true)}  dev 서버에 반영됐습니다${took ? ` ${this.dim(`· ${took}`)}` : ''}`);
    } else if (state.result === 'failed') {
      const f = state.stages.find((s) => s.status === 'fail') || {};
      this.line(` ${this.paint(`✗ ${f.label || '배포'} 단계에서 멈췄습니다`, 1, true)}${f.detail ? `  ${f.detail}` : ''}`);
      if (f.url) this.line(` ${this.dim(`자세히: ${f.url}`)}`);
    } else if (state.result === 'skipped') {
      this.line(` ${this.paint('병합 완료', 1, true)}  배포할 변경이 없어 dev 배포는 돌지 않았습니다`);
    } else {
      const cur = state.stages.find((s) => !terminal(s));
      this.line(` ${this.paint('아직 진행 중', 1, true)}  ${cur ? `${cur.label} ${WORD[cur.status]}${cur.detail ? ` (${cur.detail})` : ''}` : ''}`);
    }
    if (state.url && state.result !== 'failed') this.line(` ${this.dim(state.url)}`);
    this.line('');
    this.close();
  }

  close() {
    if (this.live) { this.write('\r\x1b[K'); this.live = false; }
    if (this.animate) this.write(SHOW);
  }
}

// ---------------------------------------------------------------- 시연용 각본

const DEMO = [
  { id: 'judge', label: '판정', steps: [['보호 파일·비밀값·테스트 삭제 검사', 1400], ['테스트 실행 (네트워크 차단 컨테이너)', 2200], ['AI 리뷰', 1600]], done: '통과' },
  { id: 'merge', label: '병합', steps: [['기준 브랜치에 병합', 700]], done: '기준 브랜치에 병합' },
  { id: 'deploy', label: 'dev 배포', steps: [['deploy.yml', 2400]], done: 'deploy.yml' },
  { id: 'verify', label: '배포 검증', steps: [['서버 응답 확인', 1800]], done: '배포 작업 성공, 서버 응답 정상' },
];

/** 시연 시작 t0 에서 elapsed 만큼 지난 시점의 상태 */
export function demoState(t0, elapsed) {
  let at = 0;
  const iso = (v) => new Date(t0 + v).toISOString();
  const stages = DEMO.map((d) => {
    const start = at;
    const len = d.steps.reduce((a, [, l]) => a + l, 0);
    at += len;
    if (elapsed >= start + len) return { id: d.id, label: d.label, status: 'ok', startedAt: iso(start), endedAt: iso(start + len), detail: d.done };
    if (elapsed < start) return { id: d.id, label: d.label, status: 'wait' };
    let acc = start;
    let detail = d.steps[0][0];
    for (const [text, l] of d.steps) { if (elapsed >= acc) detail = text; acc += l; }
    return { id: d.id, label: d.label, status: 'run', startedAt: iso(start), detail };
  });
  const state = { pr: 412, title: '예약 화면 당일 선택 막기', repo: 'example-org/web-app', startedAt: iso(0), stages, updatedAt: iso(elapsed) };
  if (elapsed >= at) { state.result = 'verified'; state.finishedAt = iso(at); }
  return state;
}

export async function runDemo(renderer, { frameMs = 80, onState } = {}) {
  const t0 = Date.now();
  let lastWrite = 0;
  for (;;) {
    const state = demoState(t0, Date.now() - t0);
    if (onState && (state.result || Date.now() - lastWrite >= 400)) { lastWrite = Date.now(); try { onState(state); } catch {} }
    if (state.result) { await renderer.finish(state); return 0; }
    renderer.update(state);
    await sleep(frameMs);
  }
}

// ---------------------------------------------------------------- 실제 자료

/** plugin 의 deploy 모듈을 불러온다. 없으면 null */
export async function loadDeployLib(url = new URL('../../plugin/scripts/lib/deploy.mjs', import.meta.url)) {
  try {
    if (!fs.existsSync(url)) return null;
    return await import(url.href);
  } catch {
    return null;
  }
}

function readStateFile(root) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(root, '.dgs', 'deploy.json'), 'utf8'));
    return s && Array.isArray(s.stages) ? s : null;
  } catch { return null; }
}

function gitRoot(cwd) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : cwd;
}

const exitFor = (result) => (result === 'failed' ? 1 : FINAL.includes(result) ? 0 : 3);

/** 폴링하며 그리기. state 를 만드는 next() 를 받아 렌더러에 흘린다. */
async function drive(renderer, next, { pollMs, timeoutMs, frameMs = 80, err }) {
  const start = Date.now();
  let lastPoll = -Infinity;
  let state = null;
  let lastErr = null;
  for (;;) {
    if (Date.now() - lastPoll >= pollMs) {
      lastPoll = Date.now();
      try {
        const s = await next();
        if (s) state = s;
        lastErr = null;
      } catch (e) {
        if (e.message !== lastErr) { renderer.line(` ${renderer.dim(`GitHub 조회 실패, 다시 시도합니다: ${e.message}`)}`); lastErr = e.message; }
        if (!state && e.fatal) { renderer.close(); err(e.message); return 2; }
      }
      if (state && FINAL.includes(state.result)) { await renderer.finish(state); return exitFor(state.result); }
      if (state) renderer.update(state);
    }
    if (Date.now() - start >= timeoutMs) {
      if (state) { await renderer.finish({ ...state, result: 'waiting' }); return 3; }
      renderer.close();
      err('시간 안에 배포 상태를 받지 못했습니다.');
      return 3;
    }
    await sleep(renderer.animate ? frameMs : Math.min(pollMs, 1000));
    renderer.tick();
  }
}

/**
 * dgs watch [--pr N] [--demo] [--config <파일>] [--interval 초] [--timeout 초]
 * 종료 코드: 0 검증 완료(또는 배포할 변경 없음), 1 실패, 2 준비 오류, 3 시간 초과
 */
export async function runWatch(ctx, opts = {}, deps = {}) {
  const stream = deps.stream || process.stdout;
  const renderer = deps.renderer || new WatchRenderer({ stream, env: ctx.env });
  const err = (l) => process.stderr.write(`${l}\n`);
  const restore = () => { if (renderer.animate) stream.write(SHOW); };
  if (stream === process.stdout) stream.on('error', (e) => { if (e && e.code === 'EPIPE') process.exit(0); });
  if (renderer.animate) process.once('SIGINT', () => { restore(); process.exit(130); });

  if (opts.demo) {
    // DGS 가 설치된 저장소 안이면 시연 상태를 .dgs/deploy.json 에도 써서 Claude Code 상태 표시줄도 같이 움직이게 한다.
    const demoLib = deps.lib !== undefined ? deps.lib : await loadDeployLib();
    const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: ctx.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const root = top.status === 0 ? top.stdout.trim() : null;
    const onState = demoLib && root && fs.existsSync(path.join(root, 'dgs.config.json')) ? (st) => demoLib.writeDeployState(root, st) : undefined;
    return runDemo(renderer, { onState });
  }

  const timeoutMs = (Number(opts.timeout) || 3600) * 1000;
  const lib = deps.lib !== undefined ? deps.lib : await loadDeployLib();
  if (lib) {
    const gh = lib.findGh(ctx.env);
    let setup;
    try { setup = lib.loadWatchConfig({ cwd: ctx.cwd, configPath: opts.config, gh }); } catch (e) { err(e.message); return 2; }
    const pr = opts.pr || lib.currentPr({ cwd: ctx.cwd, repo: setup.repo, gh });
    if (!pr) { err('이 브랜치의 PR 을 찾지 못했습니다. --pr 로 번호를 알려 주세요.'); return 2; }
    const cache = {};
    let prev = lib.readDeployState(setup.root);
    if (prev && prev.pr !== pr) prev = null;
    let first = true;
    const next = async () => {
      let snap;
      try {
        snap = await lib.gatherSnapshot({ repo: setup.repo, pr, gh, deploy: setup.deploy, cache, cwd: ctx.cwd });
      } catch (e) {
        if (first) e.fatal = true;
        throw e;
      }
      first = false;
      const state = lib.stateFromSnapshot(snap, prev);
      prev = state;
      try { lib.writeDeployState(setup.root, state); } catch { /* 화면만 그린다 */ }
      return state;
    };
    return drive(renderer, next, { pollMs: Math.max(2, Number(opts.interval) || 10) * 1000, timeoutMs, err });
  }

  // plugin 모듈이 없으면 deploy-watch 가 쓰는 파일을 읽는다
  const root = gitRoot(ctx.cwd);
  let hinted = false;
  const next = async () => {
    const s = readStateFile(root);
    if (s && (!opts.pr || s.pr === opts.pr)) return s;
    if (!hinted) { renderer.line(` ${renderer.dim('배포 상태 파일(.dgs/deploy.json)을 기다리는 중입니다. Claude 가 PR 을 올린 뒤 지켜보기를 시작하면 나타납니다.')}`); hinted = true; }
    return null;
  };
  return drive(renderer, next, { pollMs: 1000, timeoutMs, err });
}
