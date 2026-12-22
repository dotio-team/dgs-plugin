#!/usr/bin/env node
import fs from 'node:fs';
import { chooseTier, commandsFor } from './lib/tier.mjs';
import { selectE2e, specUsers } from './lib/e2e-select.mjs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tag, ok, fail, dim } from './lib/brand.mjs';
import { matchAny } from './lib/glob.mjs';
import {
  findConfigRoot,
  loadConfig,
  isGitRepo,
  currentBranch,
  headSha,
  changedFiles,
  stateFingerprint,
  listRuns,
  worktreeRoots,
  writeJson,
  updateState,
  CONFIG_FILE,
} from './lib/repo.mjs';
import { parseJsonReport, scanResultsDir, parseCounts, summarize, cleanMessage } from './lib/playwright.mjs';

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const DOCKER_DOWN = /Cannot connect to the Docker daemon|Is the docker daemon running|Could not find a valid Docker environment|docker: command not found|error during connect.*docker/i;

/** 바뀐 파일마다 상태(M, A, D, R)와 더하고 뺀 줄 수. 커밋하지 않은 새 파일은 A 다. */
export function fileStats(root, base, files) {
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout || '';
  if (!base) return files.map((p) => ({ path: p, status: 'A' }));
  const status = new Map(git(['diff', '--name-status', '--no-renames', base.mergeBase, '--']).split('\n').filter(Boolean).map((l) => { const [st, ...rest] = l.split('\t'); return [rest.join('\t'), st[0]]; }));
  const lines = new Map(git(['diff', '--numstat', '--no-renames', base.mergeBase, '--']).split('\n').filter(Boolean).map((l) => { const [a, d, ...rest] = l.split('\t'); return [rest.join('\t'), { additions: Number(a) || 0, deletions: Number(d) || 0, binary: a === '-' }]; }));
  return files.map((p) => ({ path: p, status: status.get(p) ?? 'A', ...(lines.get(p) ?? {}) }));
}

/** 큰 변경의 E2E 는 바뀐 기능과 밀접한 E2E 파일만 골라 실행 명령 뒤에 붙인다(e2e.select 가 있을 때). */
export function withSelectedSpecs(entry, root, files, notChecked) {
  const select = entry.select;
  if (!select || typeof select !== 'object' || !select.specDir) return entry;
  // 이 PC 에 E2E 환경이 없으면 고르지 않는다(runCheck 가 건너뛴다).
  if ((entry.requires?.env || []).some((name) => !process.env[name])) return entry;
  if (entry.requires?.docker && !dockerRunning()) return entry;
  const sources = {};
  try {
    for (const f of fs.readdirSync(path.join(root, select.specDir))) if (/\.[tj]sx?$/.test(f)) sources[f] = fs.readFileSync(path.join(root, select.specDir, f), 'utf8');
  } catch { return entry; }
  const specs = Object.keys(sources).filter((f) => /\.spec\.[tj]sx?$/.test(f));
  const r = selectE2e(files, specs, select, specUsers(sources));
  if (r.specs === null) { notChecked.push(`화면 흐름 검사: 전체 실행(${r.why})`); return entry; }
  if (!r.specs.length) return { ...entry, run: null, skipWhy: r.why };
  notChecked.push(`화면 흐름 검사: ${specs.length}개 중 ${r.specs.length}개만 실행(${r.why}). 나머지는 이번 변경과 관련이 적어 돌리지 않음`);
  return { ...entry, run: `${entry.run} ${r.specs.map((s) => `${select.argPrefix ?? ''}${s}`).join(' ')}` };
}

const KNOWN_DAYS = 7;

/**
 * 최근 7일 안에 다른 브랜치 두 개 이상에서도 떨어진 E2E. 이번 작업 탓이 아닐 가능성이 크다.
 * 합격으로 바꾸지는 않는다. 새로 생긴 실패를 먼저 보게 나누기만 한다.
 */
export function failingElsewhere(runs, branch, now = Date.now()) {
  const branches = new Map();
  for (const run of runs) {
    if (!run.branch || run.branch === branch || now - Date.parse(run.startedAt) > KNOWN_DAYS * 86_400_000) continue;
    for (const f of run.checks?.find((c) => c.id === 'e2e')?.failures ?? []) {
      if (f.testId === 'e2e') continue; // 테스트가 아니라 준비 단계의 실패
      if (!branches.has(f.testId)) branches.set(f.testId, new Set());
      branches.get(f.testId).add(run.branch);
    }
  }
  return new Set([...branches].filter(([, b]) => b.size >= 2).map(([id]) => id));
}

function pad(n) {
  return String(n).padStart(2, '0');
}

export function makeRunId(date = new Date()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function isoSeconds(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function commandTool(run) {
  const tokens = String(run || '').trim().split(/\s+/);
  for (const t of tokens) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) continue;
    if (t === 'env' || t === 'exec') continue;
    return t.replace(/^["']|["']$/g, '');
  }
  return null;
}

export function toolExists(tool, cwd) {
  if (!tool) return false;
  if (tool.includes('/')) {
    try {
      fs.accessSync(path.resolve(cwd, tool), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const d of dirs) {
    for (const e of exts) {
      try {
        fs.accessSync(path.join(d, tool + e), fs.constants.X_OK);
        return true;
      } catch {}
    }
  }
  return false;
}

function dockerRunning() {
  try {
    const r = spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 10000 });
    return r.status === 0;
  } catch {
    return false;
  }
}

function tail(output, lines = 60, max = 4000) {
  const text = String(output || '').replace(ANSI, '').split('\n').filter((l) => l.trim()).slice(-lines).join('\n');
  return text.length > max ? '…' + text.slice(-(max - 1)) : text;
}

const KILL_GRACE_MS = 5000;

/** pid 와 그 아래에서 띄운 모든 프로세스. 화면 검사가 띄운 서버들은 프로세스 그룹이 제각각이라 부모 관계로 찾는다. */
function processTree(pid) {
  const rows = (spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).stdout || '').split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const tree = [pid];
  for (const p of tree) for (const [child, parent] of rows) if (parent === p && !tree.includes(child)) tree.push(child);
  return tree;
}

function signalAll(pids, signal) {
  for (const p of pids) try { process.kill(p, signal); } catch { /* 이미 끝남 */ }
}

let running = null; // 지금 돌고 있는 검사 명령

// 검증을 중간에 멈추면 돌던 검사와 그것이 띄운 서버도 함께 끈다. 남으면 포트를 차지해 다음 화면 검사가 바로 실패한다.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => {
    if (running) signalAll(processTree(running.pid), 'SIGTERM');
    process.exit(code);
  });
}

function runShell(command, cwd, timeoutMs) {
  return new Promise((resolve) => {
    let output = '';
    let done = false;
    const child = spawn(command, { cwd, shell: true, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    running = child;
    const onData = (d) => {
      output += d.toString();
      if (output.length > 4 * 1024 * 1024) output = output.slice(-2 * 1024 * 1024);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => {
      output += `\n[DGS] 시간 초과(${Math.round(timeoutMs / 1000)}초)`;
      const tree = processTree(child.pid);
      signalAll(tree, 'SIGTERM');
      setTimeout(() => {
        signalAll(tree, 'SIGKILL');
        // 살아남은 프로세스가 출력을 붙잡고 있으면 close 가 오지 않는다. 기다리지 않고 끝낸다.
        child.stdout.destroy();
        child.stderr.destroy();
        finish(124);
      }, KILL_GRACE_MS);
    }, timeoutMs);
    const finish = (code) => {
      if (done) return;
      done = true;
      running = null;
      clearTimeout(timer);
      resolve({ code, output });
    };
    child.on('error', (e) => {
      output += String(e && e.message);
      finish(127);
    });
    child.on('close', (code, signal) => finish(code === null ? (signal ? 124 : 1) : code));
  });
}

function slug(text) {
  const s = String(text).normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return (s || 'test').slice(0, 60);
}

function copyMedia(src, mediaDir, base, ext, used, root) {
  if (!src) return null;
  try {
    if (!fs.existsSync(src)) return null;
    let name = `${base}${ext}`;
    let n = 2;
    while (used.has(name)) name = `${base}-${n++}${ext}`;
    used.add(name);
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.copyFileSync(src, path.join(mediaDir, name));
    return path.relative(root, path.join(mediaDir, name)).split(path.sep).join('/');
  } catch {
    return null;
  }
}

function e2eFailures(e2e, root, startedMs) {
  const jsonPath = e2e.jsonReport ? path.resolve(root, e2e.jsonReport) : null;
  if (jsonPath) {
    try {
      const st = fs.statSync(jsonPath);
      if (st.mtimeMs >= startedMs - 2000) {
        const parsed = parseJsonReport(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
        if (parsed) return { source: 'json', ...parsed };
      }
    } catch {}
  }
  if (e2e.resultsDir) {
    return { source: 'dir', failures: scanResultsDir(path.resolve(root, e2e.resultsDir)) };
  }
  return { source: 'none', failures: [] };
}

function printProgress(label) {
  if (!process.stdout.isTTY) return () => {};
  const started = Date.now();
  const draw = () => process.stdout.write(`\r\x1b[2K${dim(`  … ${label} 확인 중 ${Math.round((Date.now() - started) / 1000)}초`)}`);
  draw();
  const t = setInterval(draw, 1000);
  return () => {
    clearInterval(t);
    process.stdout.write('\r\x1b[2K');
  };
}

function secs(ms) {
  return `${(ms / 1000).toFixed(1)}초`;
}

async function runCheck(entry, ctx, isE2e) {
  const id = entry.id || (isE2e ? 'e2e' : `check-${ctx.index}`);
  const label = entry.label || (isE2e ? '화면 흐름' : id);
  const check = { id, label, status: 'skipped', durationMs: 0, summary: '', failures: [] };
  const skip = (summary, notChecked) => {
    check.summary = summary;
    if (notChecked) ctx.notChecked.push(notChecked);
    console.log(dim(`  - ${label}  ${summary}`));
    return check;
  };

  if (Array.isArray(entry.when) && entry.when.length && !ctx.files.some((f) => matchAny(f, entry.when))) {
    return skip('바뀐 파일과 관계없어 건너뜀');
  }
  if (entry.skipWhy) return skip(`돌릴 화면 흐름이 없음(${entry.skipWhy})`);
  if (!entry.run || typeof entry.run !== 'string') {
    return skip('실행 명령이 설정에 없음', `${label}(실행 명령이 설정에 없음)`);
  }
  // 이 PC 에 필요한 환경(예: E2E 테스트 계정, 로컬 서버)이 없으면 돌리지 않는다. 실패로 치지 않고 확인하지 않은 것으로 남긴다.
  const missingEnv = (entry.requires?.env || []).filter((name) => !process.env[name]);
  if (missingEnv.length) {
    const why = entry.requires.why || `이 PC 에 ${missingEnv.join(', ')} 설정이 없음`;
    return skip(`이 PC 에서는 돌리지 않음(${why})`, `${label}: ${why}`);
  }
  const tool = commandTool(entry.run);
  if (!toolExists(tool, ctx.root)) {
    return skip(`${tool} 없음`, `${label}(${tool} 없음)`);
  }
  if ((entry.requires?.docker || /\bdocker\b/.test(entry.run)) && !dockerRunning()) {
    return skip('Docker 실행 안 됨', `${label}(Docker 없음)`);
  }

  const stop = printProgress(label);
  const started = Date.now();
  const timeoutMs = (Number(entry.timeoutSec) > 0 ? Number(entry.timeoutSec) : 1800) * 1000;
  const { code, output } = await runShell(entry.run, ctx.root, timeoutMs);
  stop();
  check.durationMs = Date.now() - started;

  if (code === 127) {
    return skip('명령을 찾지 못함', `${label}(명령을 찾지 못함: ${tool})`);
  }
  if (code !== 0 && DOCKER_DOWN.test(output)) {
    check.durationMs = Date.now() - started;
    return skip('Docker 실행 안 됨', `${label}(Docker 없음)`);
  }

  let failures = [];
  let counts = parseCounts(output);
  if (isE2e) {
    const parsed = e2eFailures(entry, ctx.root, started);
    if (parsed.source === 'json') counts = { passed: parsed.passed, failed: parsed.failed };
    for (const f of parsed.failures) {
      const base = slug(f.title || f.testId);
      failures.push({
        testId: f.testId,
        title: f.title,
        message: f.message || '',
        videoPath: copyMedia(f.video, ctx.mediaDir, base, '.webm', ctx.usedMedia, ctx.root),
        screenshotPath: copyMedia(f.screenshot, ctx.mediaDir, base, '.png', ctx.usedMedia, ctx.root),
      });
    }
  }
  const passed = code === 0 && failures.length === 0;
  if (!passed && failures.length === 0) {
    failures.push({ testId: id, title: label, message: tail(output), videoPath: null, screenshotPath: null });
  }
  check.status = passed ? 'passed' : 'failed';
  check.summary = summarize(counts, passed, code);
  if (isE2e && !passed) {
    const known = failingElsewhere(worktreeRoots(ctx.root).flatMap((dir) => listRuns(dir)), currentBranch(ctx.root));
    for (const f of failures) if (known.has(f.testId)) f.failingElsewhere = true;
    failures.sort((a, b) => Number(Boolean(a.failingElsewhere)) - Number(Boolean(b.failingElsewhere)));
  }
  check.failures = passed ? [] : failures;
  if (passed) {
    console.log(ok(`${label}  ${check.summary}  ${dim(secs(check.durationMs))}`));
  } else {
    console.log(fail(`${label}  ${check.summary}  ${dim(secs(check.durationMs))}`));
    const known = check.failures.filter((f) => f.failingElsewhere).length;
    if (known) say(dim(`      이번에 새로 실패 ${check.failures.length - known}건, 최근 다른 작업에서도 실패하던 것 ${known}건(이번 작업에서 고치지 말고 PR 본문에 적기)`));
    for (const f of check.failures.filter((x) => !x.failingElsewhere).slice(0, 5)) {
      const first = cleanMessage(f.message, 200).split('\n')[0];
      console.log(dim(`      ${f.testId === id ? '' : f.testId + ': '}${first}`));
    }
  }
  return check;
}

function say(line) {
  console.log(line);
}

export async function main(argv = process.argv.slice(2)) {
  const cwdArg = argv.indexOf('--cwd');
  const cwd = cwdArg >= 0 && argv[cwdArg + 1] ? path.resolve(argv[cwdArg + 1]) : process.cwd();
  const root = findConfigRoot(cwd);
  if (!root) {
    say(tag(`${CONFIG_FILE}이 없어 검증할 것이 없습니다. DGS가 설치된 저장소에서 실행하세요.`));
    return 2;
  }
  if (!isGitRepo(root)) {
    say(tag('git 저장소가 아니어서 검증할 수 없습니다.'));
    return 2;
  }
  const config = loadConfig(root);
  if (!config) {
    say(tag(`${CONFIG_FILE}을 읽을 수 없습니다. JSON 형식을 확인하세요.`));
    return 2;
  }

  say(tag('검증 중'));
  const startedAt = new Date();
  let runId = makeRunId(startedAt);
  const runsDir = path.join(root, '.dgs', 'runs');
  for (let i = 1; fs.existsSync(path.join(runsDir, runId)); i++) {
    runId = makeRunId(new Date(startedAt.getTime() + i * 1000));
  }
  const runDir = path.join(runsDir, runId);
  const mediaDir = path.join(runDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });

  const fingerprint = stateFingerprint(root);
  const { files, base } = changedFiles(root, config.baseBranch);
  const testGlobs = Array.isArray(config.testFileGlobs) ? config.testFileGlobs : [];
  const notChecked = [];
  if (config.baseBranch && !base) {
    notChecked.push(`기준 브랜치(${config.baseBranch})를 찾지 못해 커밋하지 않은 변경만 대상으로 함`);
  }
  say(dim(`  바뀐 파일 ${files.length}개${base ? `, 기준 ${base.ref}` : ''}`));

  const ctx = { root, files, notChecked, mediaDir, usedMedia: new Set(), index: 0 };
  const verify = config.verify && typeof config.verify === 'object' ? config.verify : {};
  // 판정 서버와 같은 규칙으로 빠른 검증(light)인지 정한다. 바뀐 부분만 테스트하는 명령은 DGS_BASE_SHA 를 기준으로 쓴다.
  const { tier, why } = chooseTier(fileStats(root, base, files), verify.light, (f, globs) => matchAny(f, globs));
  if (base) process.env.DGS_BASE_SHA = base.mergeBase;
  const commands = commandsFor(Array.isArray(verify.commands) ? verify.commands : [], tier);
  if (tier === 'light') say(dim(`  작은 변경(${why})이라 빠르게 검증합니다(바뀐 부분의 테스트만)`));
  if (!commands.length && !verify.e2e) notChecked.push('검사 목록이 설정에 없음');
  const checks = [];
  for (const entry of commands) {
    ctx.index += 1;
    checks.push(await runCheck(entry && typeof entry === 'object' ? entry : {}, ctx, false));
  }
  // 화면 흐름 검사(E2E)는 작은 변경(light)에서는 돌리지 않는다. 오래 걸리고, 작은 변경은 화면 비교와 개발 서버 확인으로 충분하다.
  if (verify.e2e && typeof verify.e2e === 'object' && tier === 'light' && verify.e2e.tier === 'full') {
    notChecked.push('화면 흐름 검사(E2E): 작은 변경이라 돌리지 않음(큰 기능에서만 돈다)');
  } else if (verify.e2e && typeof verify.e2e === 'object') {
    checks.push(await runCheck(withSelectedSpecs(verify.e2e, root, files, notChecked), ctx, true));
  }

  const result = checks.some((c) => c.status === 'failed') ? 'failed' : 'passed';
  const finishedAt = new Date();
  const run = {
    schema: 1,
    runId,
    branch: currentBranch(root),
    headSha: headSha(root),
    startedAt: isoSeconds(startedAt),
    finishedAt: isoSeconds(finishedAt),
    changedFiles: files,
    testFilesChanged: files.filter((f) => matchAny(f, testGlobs)),
    checks,
    notChecked,
    result,
  };
  writeJson(path.join(runDir, 'run.json'), run);
  try {
    updateState(root, { lastVerify: { runId, fingerprint, result, finishedAt: run.finishedAt } });
  } catch {}

  for (const n of notChecked) say(dim(`  확인하지 못함: ${n}`));
  if (run.testFilesChanged.length) say(dim(`  테스트 파일이 바뀜: ${run.testFilesChanged.length}개`));
  const failedCount = checks.filter((c) => c.status === 'failed').length;
  say(result === 'passed' ? tag('검증 통과') : tag(`검증 실패 (${failedCount}개 검사)`));
  say(dim(`  기록: ${path.relative(root, path.join(runDir, 'run.json'))}`));
  return result === 'passed' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.log(tag(`검증을 끝내지 못했습니다: ${String((e && e.message) || e).split('\n')[0]}`));
      process.exitCode = 2;
    },
  );
}
