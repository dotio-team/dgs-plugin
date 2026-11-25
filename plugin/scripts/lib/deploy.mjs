// PR 이 판정, 병합, dev 배포, 배포 검증을 거치는 과정을 단계로 나타낸다.
// deriveStages 는 순수 함수(스냅숏 -> 단계), gatherSnapshot 은 GitHub 에서 스냅숏을 모은다.
// 쓰는 곳: scripts/deploy-watch.mjs, lib/deploy-status.mjs, cli/src/watch.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const DGS_CHECK_NAME = 'DGS 판정';
/** deploy 블록이 없을 때 지켜보기가 내는 안내. 배포 경로는 고객사마다 달라 기본값을 두지 않는다. */
export const MISSING_DEPLOY_MESSAGE = 'dgs.config.json 에 deploy 블록(branch, workflows, healthUrls)이 없어 배포를 지켜볼 수 없습니다. 도티오가 이 고객사 설정에 deploy 블록을 추가해야 합니다.';
/** 배포 브랜치에 들어간 뒤 이 시간 안에 배포 작업이 하나도 안 생기면 "배포할 변경 없음"으로 본다. */
export const NO_DEPLOY_GRACE_MS = 5 * 60 * 1000;
/** 배포가 끝난 뒤 상태 확인 주소가 이 시간 넘게 계속 실패하면 실패로 본다(그 전에는 재시도). */
export const HEALTH_GRACE_MS = 5 * 60 * 1000;

export const STAGE_LABELS = Object.freeze({ judge: '판정', merge: '병합', deploy: 'dev 배포', verify: '배포 검증' });
export const STATUS_WORDS = Object.freeze({ wait: '대기', run: '진행 중', ok: '완료', fail: '실패', skip: '건너뜀' });
export const FINAL_RESULTS = Object.freeze(['verified', 'failed', 'skipped']);

const FAIL_CONCLUSIONS = new Set(['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'error']);
const t = (iso) => (iso ? Date.parse(iso) : NaN);
const minIso = (list) => list.filter(Boolean).sort()[0] || undefined;
const maxIso = (list) => list.filter(Boolean).sort().at(-1) || undefined;

/** dgs.config.json 의 deploy 블록을 읽는다. branch 와 workflows 가 없으면 null(기본값 없음). healthUrls 는 없으면 []. */
export function deployConfig(config) {
  const d = config && typeof config.deploy === 'object' && config.deploy;
  if (!d) return null;
  const branch = typeof d.branch === 'string' && d.branch ? d.branch : null;
  const workflows = Array.isArray(d.workflows) ? d.workflows.filter((w) => typeof w === 'string' && w) : [];
  if (!branch || !workflows.length) return null;
  return { branch, workflows, healthUrls: Array.isArray(d.healthUrls) ? d.healthUrls.filter((u) => typeof u === 'string') : [] };
}

/** "4분 41초", "42초", "1시간 3분" */
export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 ${String(s % 60).padStart(2, '0')}초`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 ${m % 60}분`;
  return `${Math.floor(h / 24)}일 ${h % 24}시간`;
}

function aggregate(checks) {
  if (checks.some((c) => c.status === 'completed' && FAIL_CONCLUSIONS.has(c.conclusion))) return 'fail';
  if (checks.some((c) => c.status !== 'completed')) return 'run';
  return 'ok';
}

function judgeStage(s) {
  const checks = Array.isArray(s.checks) ? s.checks : [];
  const dgs = checks.filter((c) => c.name === DGS_CHECK_NAME).sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
  const used = dgs.length ? [dgs[0]] : checks.filter((c) => c.conclusion !== 'stale');
  const base = { id: 'judge', label: STAGE_LABELS.judge };
  const prState = s.pr.state;
  if (!used.length) {
    if (prState === 'OPEN') return { ...base, status: 'wait', startedAt: s.pr.createdAt, detail: '판정 시작 대기' };
    return { ...base, status: 'skip', detail: '판정 기록 없음' };
  }
  let status = aggregate(used);
  // DGS 판정 없이 사람이 병합한 PR 은 다른 검사 실패가 있어도 판정 단계를 실패로 보지 않는다(병합이 이미 결정됨).
  const overridden = !dgs.length && status === 'fail' && prState === 'MERGED';
  if (overridden) status = 'skip';
  const startedAt = minIso(used.map((c) => c.startedAt));
  const endedAt = status === 'run' ? undefined : maxIso(used.map((c) => c.completedAt));
  let detail;
  if (dgs.length) detail = status === 'ok' ? '통과' : status === 'fail' ? '거절' : '검사 중';
  else {
    const failed = used.filter((c) => c.status === 'completed' && FAIL_CONCLUSIONS.has(c.conclusion)).map((c) => c.name);
    if (overridden) detail = `DGS 판정 없음, 실패한 검사(${failed.join(', ')})가 있었지만 병합됨`;
    else detail = failed.length ? `실패한 검사: ${failed.join(', ')}` : `DGS 판정 없음, 다른 검사 ${used.length}개 기준`;
  }
  const out = { ...base, status, startedAt, detail };
  if (endedAt) out.endedAt = endedAt;
  const url = (dgs[0] || used.find((c) => FAIL_CONCLUSIONS.has(c.conclusion)) || {}).url;
  if (url) out.url = url;
  return out;
}

function mergeStage(s, judge) {
  const base = { id: 'merge', label: STAGE_LABELS.merge };
  if (s.pr.state === 'MERGED') return { ...base, status: 'ok', startedAt: judge.endedAt || s.pr.mergedAt, endedAt: s.pr.mergedAt, detail: `${s.pr.baseRef || '기준 브랜치'} 에 병합` };
  if (s.pr.state === 'CLOSED') return { ...base, status: 'fail', detail: '병합하지 않고 닫힘' };
  if (judge.status === 'fail') return { ...base, status: 'wait', detail: '판정 거절로 병합하지 않음' };
  return { ...base, status: 'wait', detail: '병합 대기' };
}

function deployStage(s, now) {
  const base = { id: 'deploy', label: STAGE_LABELS.deploy };
  const d = s.deploy || {};
  const branch = d.branch;
  if (s.pr.state !== 'MERGED') return { ...base, status: 'wait', detail: '병합 뒤 시작' };
  if (d.contains !== true) {
    const from = s.pr.baseRef && s.pr.baseRef !== branch ? `${s.pr.baseRef} 에서 ` : '';
    return { ...base, status: 'wait', startedAt: s.pr.mergedAt, detail: `${branch} 반영 대기 (${from}${branch} 브랜치로 올리면 배포가 시작됩니다)` };
  }
  const runs = Array.isArray(d.runs) ? d.runs : [];
  if (!runs.length) {
    const since = d.pushedAt || s.pr.mergedAt;
    if (Number.isFinite(t(since)) && now - t(since) > NO_DEPLOY_GRACE_MS) return { ...base, status: 'skip', detail: '배포할 변경 없음 (배포 작업이 돌지 않음)' };
    return { ...base, status: 'wait', startedAt: since, detail: '배포 작업 시작 대기' };
  }
  const startedAt = minIso(runs.map((r) => r.startedAt));
  const failed = runs.filter((r) => r.status === 'completed' && r.conclusion !== 'success' && r.conclusion !== 'skipped');
  if (failed.length) return { ...base, status: 'fail', startedAt, endedAt: maxIso(failed.map((r) => r.updatedAt)), detail: `${failed.map((r) => r.workflow).join(', ')} 실패`, url: failed[0].url };
  const running = runs.filter((r) => r.status !== 'completed');
  if (running.length) return { ...base, status: 'run', startedAt, detail: running.map((r) => r.workflow).join(', '), url: running[0].url };
  const missing = (d.workflows || []).filter((w) => !runs.some((r) => r.workflow === w));
  const detail = runs.map((r) => r.workflow).join(', ') + (missing.length ? ` (${missing.join(', ')} 는 바뀐 것이 없어 돌지 않음)` : '');
  return { ...base, status: 'ok', startedAt, endedAt: maxIso(runs.map((r) => r.updatedAt)), detail, url: runs[0].url };
}

function verifyStage(s, deploy, now) {
  const base = { id: 'verify', label: STAGE_LABELS.verify };
  if (deploy.status === 'fail' || deploy.status === 'skip') return { ...base, status: 'skip', detail: deploy.status === 'skip' ? '배포가 없어 건너뜀' : '배포 실패로 건너뜀' };
  if (deploy.status !== 'ok') return { ...base, status: 'wait', detail: '배포 뒤 시작' };
  const urls = (s.deploy && s.deploy.healthUrls) || [];
  if (!urls.length) return { ...base, status: 'ok', startedAt: deploy.endedAt, endedAt: deploy.endedAt, detail: '배포 작업 모두 성공' };
  const health = Array.isArray(s.health) ? s.health : [];
  const bad = urls.filter((u) => !health.some((h) => h.url === u && h.ok));
  if (!bad.length) return { ...base, status: 'ok', startedAt: deploy.endedAt, endedAt: maxIso(health.map((h) => h.checkedAt)) || s.now, detail: `배포 작업 성공, 서버 응답 ${urls.length}곳 정상` };
  if (now - t(deploy.endedAt) > HEALTH_GRACE_MS) {
    const h = health.find((x) => x.url === bad[0]);
    return { ...base, status: 'fail', startedAt: deploy.endedAt, endedAt: s.now, detail: `서버 응답 이상: ${bad[0]} (${h ? h.status || h.error : '응답 없음'})` };
  }
  return { ...base, status: 'run', startedAt: deploy.endedAt, detail: `서버 응답 확인 중 (${urls.length - bad.length}/${urls.length})` };
}

/**
 * 스냅숏 -> 단계 4개 [{id, label, status, startedAt?, endedAt?, detail?, url?}]
 * status: 'wait' | 'run' | 'ok' | 'fail' | 'skip'
 */
export function deriveStages(snapshot) {
  const now = t(snapshot.now) || Date.now();
  const judge = judgeStage(snapshot);
  const merge = mergeStage(snapshot, judge);
  const deploy = deployStage(snapshot, now);
  const verify = verifyStage(snapshot, deploy, now);
  return [judge, merge, deploy, verify];
}

/** 단계 -> 'verified' | 'failed' | 'skipped' | null(아직 진행 중) */
export function deriveResult(stages) {
  if (stages.some((st) => st.status === 'fail')) return 'failed';
  const by = Object.fromEntries(stages.map((st) => [st.id, st]));
  if (by.verify && by.verify.status === 'ok') return 'verified';
  if (by.merge && by.merge.status === 'ok' && by.deploy && by.deploy.status === 'skip') return 'skipped';
  return null;
}

/** 단계가 바뀐 것만 한국어 한 줄씩. prev 가 없으면 지금 상태 전부. */
export function stageChangeLines(prevStages, stages) {
  const lines = [];
  const icon = { wait: '·', run: '▶', ok: '✓', fail: '✗', skip: '-' };
  for (const st of stages) {
    const old = (prevStages || []).find((p) => p.id === st.id);
    if (old && old.status === st.status && old.detail === st.detail) continue;
    let line = `${icon[st.status] || '·'} ${st.label} ${STATUS_WORDS[st.status] || st.status}`;
    if (st.detail) line += `: ${st.detail}`;
    if (st.status === 'ok' && st.id !== 'merge' && t(st.endedAt) > t(st.startedAt)) line += ` (${formatDuration(t(st.endedAt) - t(st.startedAt))})`;
    lines.push(line);
  }
  return lines;
}

/** 전체 걸린 시간. PR 을 연 때부터 끝난 때(또는 now)까지. */
export function totalMs(state, now = Date.now()) {
  const start = t(state.startedAt) || t(minIso((state.stages || []).map((s) => s.startedAt)));
  const end = t(state.finishedAt) || now;
  return Number.isFinite(start) ? end - start : NaN;
}

/** Claude 가 그대로 전달할 수 있는 짧은 한국어 요약 */
export function summaryLines(state, now = Date.now()) {
  const pr = `PR #${state.pr}${state.title ? ` "${state.title}"` : ''}`;
  const stages = state.stages || [];
  const trail = stages.map((s) => `${s.label} ${STATUS_WORDS[s.status] || s.status}`).join(', ');
  const total = totalMs(state, now);
  const took = Number.isFinite(total) ? ` (총 ${formatDuration(total)})` : '';
  if (state.result === 'verified') return [`DGS 배포 검증 완료: ${pr} 이 dev 서버에 반영됐습니다${took}.`, `단계: ${trail}`];
  if (state.result === 'failed') {
    const f = stages.find((s) => s.status === 'fail') || {};
    return [`DGS 배포 실패: ${pr} 이 ${f.label || '어느'} 단계에서 멈췄습니다. ${f.detail || ''}`.trim(), ...(f.url ? [`자세히: ${f.url}`] : []), `단계: ${trail}`];
  }
  if (state.result === 'skipped') return [`DGS: ${pr} 은 병합됐고, 배포할 변경이 없어 dev 배포는 돌지 않았습니다.`, `단계: ${trail}`];
  const cur = stages.find((s) => s.status === 'run' || s.status === 'wait');
  const where = cur ? `${cur.label} ${STATUS_WORDS[cur.status]}${cur.detail ? ` (${cur.detail})` : ''}` : '진행 중';
  return [`DGS: ${pr} 은 아직 끝나지 않았습니다. 지금: ${where}.`, `단계: ${trail}`];
}

// ---------------------------------------------------------------- GitHub 조회

/** 진짜 GitHub CLI 위치. PATH 의 gh 가 다른 패키지일 수 있어 알려진 경로를 먼저 본다. */
export function findGh(env = process.env, exists = fs.existsSync) {
  if (env.DGS_GH) return env.DGS_GH;
  for (const p of ['/opt/homebrew/bin/gh', '/usr/local/bin/gh']) if (exists(p)) return p;
  return 'gh';
}

export function ghRun(gh, args, { cwd } = {}) {
  const r = spawnSync(gh, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error || r.status !== 0) {
    const msg = (r.stderr || (r.error && r.error.message) || '').trim().split('\n')[0];
    const e = new Error(`gh ${args.slice(0, 2).join(' ')} 실패: ${msg || `종료 코드 ${r.status}`}`);
    e.stderr = r.stderr || '';
    throw e;
  }
  return r.stdout;
}

export const ghJson = (gh, args, opts) => JSON.parse(ghRun(gh, args, opts) || 'null');

/** sha 가 base 를 포함하는지(base 와 같거나 앞섬). 결과는 cache.contains 에 둔다. */
function containsSha(api, repo, base, head, cache) {
  const key = `${base}...${head}`;
  if (cache.contains[key] !== undefined) return cache.contains[key];
  let yes = false;
  try {
    const c = api([`repos/${repo}/compare/${base}...${head}`, '--jq', '{status: .status}']);
    yes = c && (c.status === 'identical' || c.status === 'ahead');
  } catch (e) {
    if (!/404|422|No common ancestor|Not Found/i.test(e.stderr || e.message)) throw e;
  }
  cache.contains[key] = yes;
  return yes;
}

/**
 * GitHub 에서 스냅숏을 모은다. 읽기만 한다.
 * cache 는 폴링 사이에 재사용(같은 비교를 다시 묻지 않음).
 */
export async function gatherSnapshot({ repo, pr, gh = findGh(), deploy, cache = {}, now = Date.now(), fetchImpl = globalThis.fetch, cwd } = {}) {
  if (!deploy || !deploy.branch) throw new Error(MISSING_DEPLOY_MESSAGE);
  cache.contains = cache.contains || {};
  const api = (args) => ghJson(gh, ['api', ...args], { cwd });
  const v = ghJson(gh, ['pr', 'view', String(pr), '-R', repo, '--json', 'number,title,url,state,createdAt,mergedAt,mergeCommit,headRefOid,baseRefName'], { cwd });
  const snap = {
    now: new Date(now).toISOString(),
    repo,
    pr: {
      number: v.number, title: v.title, url: v.url, state: v.state, createdAt: v.createdAt,
      mergedAt: v.mergedAt || null, mergeSha: (v.mergeCommit && v.mergeCommit.oid) || null, headSha: v.headRefOid, baseRef: v.baseRefName,
    },
    checks: [],
    deploy: { branch: deploy.branch, workflows: deploy.workflows, healthUrls: deploy.healthUrls, contains: null, pushedAt: null, runs: [] },
    health: null,
  };

  const runs = api([`repos/${repo}/commits/${v.headRefOid}/check-runs?per_page=100`, '--jq', '[.check_runs[] | {name, status, conclusion, startedAt: .started_at, completedAt: .completed_at, url: .html_url}]']) || [];
  const statuses = api([`repos/${repo}/commits/${v.headRefOid}/status`, '--jq', '[.statuses[] | {name: .context, state, updatedAt: .updated_at, url: .target_url}]']) || [];
  snap.checks = [
    ...runs,
    ...statuses.map((s) => ({
      name: s.name,
      status: s.state === 'pending' ? 'in_progress' : 'completed',
      conclusion: s.state === 'pending' ? null : s.state,
      startedAt: s.updatedAt, completedAt: s.state === 'pending' ? null : s.updatedAt, url: s.url,
    })),
  ];

  const merge = snap.pr.mergeSha;
  if (snap.pr.state !== 'MERGED' || !merge) return snap;
  const d = snap.deploy;
  d.contains = cache.branchContains === true ? true : containsSha(api, repo, merge, d.branch, { contains: {} });
  if (d.contains) cache.branchContains = true;
  if (!d.contains) return snap;

  // 배포 브랜치에 처음 들어간 push 시각
  if (!cache.pushedAt) {
    try {
      const acts = api([`repos/${repo}/activity?ref=${encodeURIComponent(`refs/heads/${d.branch}`)}&per_page=50`, '--jq', '[.[] | {timestamp, after}]']) || [];
      const after = acts.filter((a) => t(a.timestamp) >= t(snap.pr.mergedAt) - 60000).sort((a, b) => t(a.timestamp) - t(b.timestamp));
      for (const a of after.slice(0, 15)) {
        if (containsSha(api, repo, merge, a.after, cache)) { cache.pushedAt = a.timestamp; break; }
      }
    } catch { /* 활동 기록을 못 읽으면 병합 시각으로 대신한다 */ }
  }
  d.pushedAt = cache.pushedAt || null;

  const since = snap.pr.mergedAt.slice(0, 10);
  for (const wf of d.workflows) {
    let list;
    try {
      list = api([`repos/${repo}/actions/workflows/${encodeURIComponent(wf)}/runs?branch=${encodeURIComponent(d.branch)}&per_page=30&created=${encodeURIComponent(`>=${since}`)}`,
        '--jq', '[.workflow_runs[] | {id, headSha: .head_sha, status, conclusion, createdAt: .created_at, startedAt: .run_started_at, updatedAt: .updated_at, url: .html_url, event}]']) || [];
    } catch (e) {
      if (/404|Not Found/i.test(e.stderr || e.message)) continue;
      throw e;
    }
    const cands = list.filter((r) => r.event !== 'workflow_dispatch' && t(r.createdAt) >= t(snap.pr.mergedAt) - 60000).sort((a, b) => t(a.createdAt) - t(b.createdAt));
    for (const r of cands) {
      if (containsSha(api, repo, merge, r.headSha, cache)) { d.runs.push({ workflow: wf, ...r }); break; }
    }
  }

  const allOk = d.runs.length && d.runs.every((r) => r.status === 'completed' && r.conclusion === 'success');
  if (allOk && d.healthUrls.length && fetchImpl) {
    snap.health = await Promise.all(d.healthUrls.map(async (url) => {
      const checkedAt = new Date().toISOString();
      try {
        const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(10000) });
        return { url, status: res.status, ok: res.status >= 200 && res.status < 300, checkedAt };
      } catch (e) {
        return { url, ok: false, error: e && e.name === 'TimeoutError' ? '시간 초과' : '연결 실패', checkedAt };
      }
    }));
  }
  return snap;
}

/** 스냅숏 -> .dgs/deploy.json 에 쓸 상태 */
export function stateFromSnapshot(snapshot, prevState) {
  const stages = deriveStages(snapshot);
  const result = deriveResult(stages);
  const state = {
    pr: snapshot.pr.number,
    title: snapshot.pr.title,
    url: snapshot.pr.url,
    repo: snapshot.repo,
    startedAt: snapshot.pr.createdAt,
    stages,
    updatedAt: snapshot.now,
  };
  if (result) {
    state.result = result;
    const ends = stages.map((s) => s.endedAt).filter(Boolean);
    state.finishedAt = (prevState && prevState.result === result && prevState.finishedAt) || maxIso(ends) || snapshot.now;
  }
  return state;
}

// ---------------------------------------------------------------- 파일

export const deployFile = (root) => path.join(root, '.dgs', 'deploy.json');

/** 임시 파일에 쓴 뒤 이름을 바꿔 원자적으로 쓴다. */
export function writeDeployState(root, state) {
  const file = deployFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function readDeployState(root) {
  try {
    const s = JSON.parse(fs.readFileSync(deployFile(root), 'utf8'));
    return s && typeof s === 'object' && Array.isArray(s.stages) ? s : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 설정과 PR 찾기

export function findConfigFile(startDir) {
  let dir = path.resolve(startDir || process.cwd());
  for (;;) {
    const f = path.join(dir, 'dgs.config.json');
    if (fs.existsSync(f)) return f;
    if (fs.existsSync(path.join(dir, '.git'))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** 작업 폴더의 루트: dgs.config.json 이 있는 곳, 없으면 git 최상위, 없으면 cwd */
export function workRoot(cwd) {
  const f = findConfigFile(cwd);
  if (f) return path.dirname(f);
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : path.resolve(cwd);
}

/** {config, repo, deploy, root}. configPath 가 없으면 cwd 에서 위로 찾는다. */
export function loadWatchConfig({ cwd = process.cwd(), configPath, gh = findGh() } = {}) {
  const root = workRoot(cwd);
  const file = configPath ? path.resolve(cwd, configPath) : findConfigFile(cwd);
  let config = null;
  if (file) {
    try { config = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`설정 파일을 읽지 못했습니다: ${file}`); }
  }
  const deploy = deployConfig(config);
  if (!deploy) throw new Error(MISSING_DEPLOY_MESSAGE);
  let repo = config && typeof config.repo === 'string' ? config.repo : null;
  if (!repo) {
    try { repo = ghJson(gh, ['repo', 'view', '--json', 'nameWithOwner'], { cwd }).nameWithOwner; } catch { repo = null; }
  }
  if (!repo) throw new Error('어느 GitHub 저장소인지 알 수 없습니다. dgs.config.json 의 repo 를 확인하거나 --config 로 지정하세요.');
  return { config, repo, deploy, root };
}

/** 현재 브랜치의 열린 PR, 없으면 가장 최근 PR 번호 */
export function currentPr({ cwd = process.cwd(), repo, gh = findGh() } = {}) {
  try {
    const v = ghJson(gh, ['pr', 'view', '--json', 'number,state'], { cwd });
    if (v && v.number) return v.number;
  } catch { /* 열린 PR 없음 */ }
  const b = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const branch = b.status === 0 ? b.stdout.trim() : '';
  if (!branch || branch === 'HEAD') return null;
  try {
    const list = ghJson(gh, ['pr', 'list', '-R', repo, '--head', branch, '--state', 'all', '--limit', '1', '--json', 'number'], { cwd });
    return list && list[0] ? list[0].number : null;
  } catch {
    return null;
  }
}
