import fs from 'node:fs';
import path from 'node:path';
import { readSettings, SettingsError } from './settings.mjs';
import { projectRoot } from './install.mjs';
import { okLine, noteLine, failLine, hintLine, tag } from './ui.mjs';

/** 두 설정 파일 어디선가 DGS 플러그인이 켜져 있는지. */
export function pluginEnabled(root) {
  const found = [];
  for (const name of ['settings.json', 'settings.local.json']) {
    try {
      const { data } = readSettings(path.join(root, '.claude', name));
      const ep = data.enabledPlugins || {};
      for (const [id, v] of Object.entries(ep)) if (/@dotio-dgs$/.test(id) && v === true) found.push({ id, file: name });
    } catch (e) {
      if (!(e instanceof SettingsError)) throw e;
    }
  }
  return found;
}

export function lastRun(root) {
  const dir = path.join(root, '.dgs', 'runs');
  let names = [];
  try { names = fs.readdirSync(dir).sort(); } catch { return null; }
  for (const n of names.reverse()) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, n, 'run.json'), 'utf8'));
      return { runId: j.runId || n, result: j.result, finishedAt: j.finishedAt || j.startedAt || null, checks: j.checks || [] };
    } catch { /* 다음 회차 */ }
  }
  return null;
}

/** 가장 최근 회차 파일의 거절 사유 수. */
export function pendingReasons(root) {
  const dir = path.join(root, '.dgs', 'rework');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /\.json$/.test(f)); } catch { return null; }
  if (!files.length) return { round: null, count: 0 };
  const num = (f) => Number((/round-(\d+)/.exec(f) || [])[1] || 0);
  files.sort((a, b) => num(a) - num(b) || a.localeCompare(b));
  const latest = files[files.length - 1];
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, latest), 'utf8'));
    return { round: j.round ?? num(latest), count: Array.isArray(j.reasons) ? j.reasons.length : 0 };
  } catch { return { round: null, count: 0, broken: true }; }
}

export function openPr(ctx, root, branch) {
  const r = ctx.exec('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,title,url', '--limit', '1'], { cwd: root });
  if (r.error || r.status !== 0) return { available: false };
  try {
    const arr = JSON.parse(r.stdout || '[]');
    return { available: true, pr: arr[0] || null };
  } catch { return { available: false }; }
}

export function runStatus(ctx) {
  const root = projectRoot(ctx);
  if (!root) {
    ctx.out(failLine('git 저장소가 아닙니다', ''));
    ctx.out(hintLine('고객 저장소 폴더 안에서 실행해 주세요.'));
    return 1;
  }
  ctx.out(tag('현재 상태'));
  let br = ctx.exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root });
  if (br.status !== 0) br = ctx.exec('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: root }); // 커밋이 아직 없는 저장소
  const branch = br.status === 0 && br.stdout.trim() ? br.stdout.trim() : '(알 수 없음)';
  ctx.out(okLine('브랜치', branch));

  const en = pluginEnabled(root);
  ctx.out(en.length ? okLine('DGS 플러그인', `켜져 있음 (${en[0].id})`) : noteLine('DGS 플러그인', '켜져 있지 않음. dgs install 을 실행해 주세요'));

  const run = lastRun(root);
  if (!run) ctx.out(noteLine('마지막 검증', '아직 검증 기록이 없습니다'));
  else {
    const label = run.result === 'passed' ? '통과' : run.result === 'failed' ? '실패' : String(run.result || '알 수 없음');
    ctx.out((run.result === 'failed' ? noteLine : okLine)('마지막 검증', `${label} · ${run.finishedAt || run.runId}`));
  }

  const pr = pendingReasons(root);
  if (!pr || pr.round === null && pr.count === 0) ctx.out(okLine('받은 거절 사유', '없음'));
  else ctx.out((pr.count ? noteLine : okLine)('받은 거절 사유', `${pr.count}건${pr.round ? ` (${pr.round}회차)` : ''}`));

  const p = openPr(ctx, root, branch);
  if (!p.available) ctx.out(noteLine('열린 PR', 'gh 를 쓸 수 없어 확인하지 못했습니다'));
  else if (!p.pr) ctx.out(okLine('열린 PR', '이 브랜치의 열린 PR 은 없습니다'));
  else {
    ctx.out(okLine('열린 PR', `#${p.pr.number} ${p.pr.title}`));
    ctx.out(hintLine(p.pr.url));
  }
  return 0;
}
