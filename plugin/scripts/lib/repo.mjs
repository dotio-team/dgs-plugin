import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CONFIG_FILE = 'dgs.config.json';
const DGS_EXCLUDE = ':(exclude).dgs';

export function readStdinJson() {
  try {
    if (process.stdin.isTTY) return {};
    const raw = fs.readFileSync(0, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function findConfigRoot(startDir) {
  let dir = path.resolve(startDir || process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(dir, CONFIG_FILE))) return dir;
    if (fs.existsSync(path.join(dir, '.git'))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// 작업 공간 표시 파일: 고객사 저장소를 모아 두는 폴더(예: ~/acme)에 둔다. dgs.config.json 이 아직 없는 새 폴더·새 저장소도
// 이 안에 있으면 기본 안전 규칙을 받는다. 이 파일도 설정도 없는 폴더에서는 DGS 가 아무것도 하지 않는다.
export const WORKSPACE_FILE = '.dgs-workspace.json';

export function findWorkspace(startDir) {
  let dir = path.resolve(startDir || process.cwd());
  for (;;) {
    const file = path.join(dir, WORKSPACE_FILE);
    if (fs.existsSync(file)) {
      try {
        const ws = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (ws && typeof ws.customer === 'string' && /^[a-z0-9-]+$/.test(ws.customer)) return { ...ws, root: dir };
      } catch {}
      return null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadConfig(root) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(root, CONFIG_FILE), 'utf8'));
    return cfg && typeof cfg === 'object' ? cfg : null;
  } catch {
    return null;
  }
}

export function gitRaw(cwd, args, input) {
  try {
    const r = spawnSync('git', args, {
      cwd,
      input,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      timeout: 20000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    if (r.error || r.status !== 0) return null;
    return r.stdout;
  } catch {
    return null;
  }
}

export function git(cwd, args, input) {
  const out = gitRaw(cwd, args, input);
  return out === null ? null : out.trim();
}

export function isGitRepo(root) {
  return git(root, ['rev-parse', '--is-inside-work-tree']) === 'true';
}

export function currentBranch(root) {
  const b = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (b && b !== 'HEAD') return b;
  const sym = git(root, ['symbolic-ref', '--short', 'HEAD']);
  return sym || null;
}

export function headSha(root) {
  return git(root, ['rev-parse', 'HEAD']);
}

function splitZ(out) {
  return out ? out.split('\0').filter(Boolean) : [];
}

function isDgsPath(f) {
  return f === '.dgs' || f.startsWith('.dgs/');
}

export function untrackedFiles(root) {
  return splitZ(gitRaw(root, ['ls-files', '-o', '--exclude-standard', '-z'])).filter((f) => !isDgsPath(f));
}

// 로컬 기준 브랜치는 당겨 오지 않으면 며칠씩 뒤처진다. 그것과 비교하면 이미 병합된 남의 변경까지 이 작업이 바꾼 것으로 센다.
// 그래서 로컬과 원격 가운데 갈라진 지점이 HEAD 에 더 가까운 쪽을 쓴다.
export function resolveBase(root, baseBranch) {
  if (!baseBranch || !headSha(root)) return null;
  let best = null;
  for (const ref of [baseBranch, `origin/${baseBranch}`]) {
    if (!git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) continue;
    const mergeBase = git(root, ['merge-base', 'HEAD', ref]);
    if (!mergeBase) continue;
    if (!best || (mergeBase !== best.mergeBase && git(root, ['merge-base', '--is-ancestor', best.mergeBase, mergeBase]) !== null)) best = { ref, mergeBase };
  }
  return best;
}

export function changedFiles(root, baseBranch) {
  const base = resolveBase(root, baseBranch);
  const head = headSha(root);
  let tracked = [];
  if (base) {
    tracked = splitZ(gitRaw(root, ['diff', '--name-only', '-z', base.mergeBase, '--']));
  } else if (head) {
    tracked = splitZ(gitRaw(root, ['diff', '--name-only', '-z', 'HEAD', '--']));
  } else {
    tracked = splitZ(gitRaw(root, ['diff', '--name-only', '-z', '--cached', '--']));
  }
  const all = new Set([...tracked, ...untrackedFiles(root)].filter((f) => !isDgsPath(f)));
  return { files: [...all].sort(), base };
}

export function stateFingerprint(root) {
  const h = crypto.createHash('sha256');
  const head = headSha(root) || 'NO_HEAD';
  h.update(`head:${head}\n`);
  const diffArgs = head === 'NO_HEAD'
    ? ['diff', '--cached', '--binary', '--', '.', DGS_EXCLUDE]
    : ['diff', 'HEAD', '--binary', '--', '.', DGS_EXCLUDE];
  h.update(gitRaw(root, diffArgs) || '');
  const untracked = untrackedFiles(root);
  if (untracked.length) {
    const hashes = gitRaw(root, ['hash-object', '--stdin-paths'], untracked.join('\n') + '\n') || '';
    h.update(`untracked:${untracked.join('\0')}\n${hashes}`);
  }
  return h.digest('hex');
}

export function dgsDir(root) {
  return path.join(root, '.dgs');
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function readState(root) {
  return readJson(path.join(dgsDir(root), 'state.json')) || {};
}

export function updateState(root, patch) {
  const next = { ...readState(root), ...patch };
  writeJson(path.join(dgsDir(root), 'state.json'), next);
  return next;
}

const SESSION_TTL_MS = 24 * 3600 * 1000;

export function markMode(root, sessionId, patch = {}, now = Date.now()) {
  const id = sessionId || '_last';
  const state = readState(root);
  const sessions = {};
  for (const [k, v] of Object.entries(state.modeSessions || {})) {
    const t = Date.parse((v && v.at) || '');
    if (Number.isFinite(t) && now - t < SESSION_TTL_MS) sessions[k] = v;
  }
  const clean = {};
  for (const k of ['choice', 'active', 'escalated', 'stopAsked', 'edited']) if (patch[k] !== undefined) clean[k] = patch[k];
  sessions[id] = { ...(sessions[id] || {}), ...clean, at: new Date(now).toISOString() };
  writeJson(path.join(dgsDir(root), 'state.json'), { ...state, modeSessions: sessions });
  return sessions[id];
}

export function sessionMode(root, sessionId) {
  if (!sessionId) return null;
  const s = (readState(root).modeSessions || {})[sessionId];
  return s && typeof s === 'object' ? s : null;
}

export function listRuns(root, branch) {
  const runsDir = path.join(dgsDir(root), 'runs');
  let names = [];
  try {
    names = fs.readdirSync(runsDir).filter((n) => /^\d{8}-\d{6}/.test(n)).sort();
  } catch {
    return [];
  }
  const runs = [];
  for (const n of names) {
    const run = readJson(path.join(runsDir, n, 'run.json'));
    if (!run) continue;
    if (branch && run.branch && run.branch !== branch) continue;
    runs.push(run);
  }
  return runs;
}

/** 이 저장소의 모든 작업 폴더(git worktree). 못 읽으면 이 폴더만. */
export function worktreeRoots(root) {
  const out = git(root, ['worktree', 'list', '--porcelain']) || '';
  const dirs = out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  return dirs.length ? dirs : [root];
}

export function latestRun(root, branch) {
  const runs = listRuns(root, branch);
  return runs.length ? runs[runs.length - 1] : null;
}

export function listRework(root) {
  const dir = path.join(dgsDir(root), 'rework');
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => /^round-\d+\.json$/.test(n));
  } catch {
    return [];
  }
  return names
    .map((n) => {
      const file = path.join(dir, n);
      const data = readJson(file);
      if (!data) return null;
      let mtime = 0;
      try {
        mtime = fs.statSync(file).mtimeMs;
      } catch {}
      return { file, round: Number(n.match(/\d+/)[0]), data, mtime };
    })
    .filter(Boolean)
    .sort((a, b) => a.round - b.round);
}

function timeOf(value, fallback) {
  const t = Date.parse(value || '');
  return Number.isFinite(t) ? t : fallback;
}

export function pendingRework(root, branch) {
  const rounds = listRework(root);
  if (!rounds.length) return null;
  const last = rounds[rounds.length - 1];
  const verdict = last.data;
  if (verdict.verdict !== 'rejected') return null;
  if (verdict.headSha && headSha(root)) {
    const r = spawnSync('git', ['merge-base', '--is-ancestor', verdict.headSha, 'HEAD'], { cwd: root, stdio: 'ignore' });
    if (r.status !== 0) return null;
  }
  const received = timeOf(verdict.receivedAt, last.mtime);
  const run = latestRun(root, branch);
  if (run) {
    const ranAt = timeOf(run.finishedAt || run.startedAt, 0);
    if (ranAt >= received) return null;
  }
  return { round: last.round, file: last.file, verdict };
}

export function shellQuote(p) {
  return `"${String(p).replace(/(["\\$`])/g, '\\$1')}"`;
}

export function scriptCommand(name) {
  return `node ${shellQuote(path.join(PLUGIN_ROOT, 'scripts', name))}`;
}
