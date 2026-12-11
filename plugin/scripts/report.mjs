#!/usr/bin/env node
// DGS 보고서 생성기: .dgs/runs/*/run.json 에서 .dgs/report/index.html 을 조립한다.
// 에이전트가 쓴 글은 들어가지 않는다. 기록된 사실과 고정 문구만 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { compareDir, findPlaywrightDir, loadCompare } from './compare.mjs';
import { loadConfig } from './lib/repo.mjs';

// ---------- 읽기 ----------

function git(repoDir, args) {
  try {
    const r = spawnSync('git', args, { cwd: repoDir, encoding: 'utf8', timeout: 15000 });
    if (r.error || r.status !== 0) return null;
    return r.stdout;
  } catch {
    return null;
  }
}

export function currentBranch(repoDir) {
  const out = git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const b = out && out.trim();
  return b && b !== 'HEAD' ? b : null;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function normalizeRun(raw, runId) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.checks)) return null;
  return {
    ...raw,
    runId: raw.runId || runId,
    checks: raw.checks.map((c) => ({ ...c, failures: Array.isArray(c.failures) ? c.failures : [] })),
    notChecked: Array.isArray(raw.notChecked) ? raw.notChecked : [],
    testFilesChanged: Array.isArray(raw.testFilesChanged) ? raw.testFilesChanged : [],
    result: raw.result || (raw.checks.some((c) => c.status === 'failed') ? 'failed' : 'passed'),
  };
}

/** .dgs/runs 아래 각 회차의 run.json 을 시간순으로 읽는다. branch 를 주면 그 브랜치 것만. */
export function loadRuns(repoDir, { branch } = {}) {
  const dir = path.join(repoDir, '.dgs', 'runs');
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const runs = [];
  for (const name of names.sort()) {
    const run = normalizeRun(readJson(path.join(dir, name, 'run.json')), name);
    if (!run) continue;
    if (branch && run.branch && run.branch !== branch) continue;
    runs.push(run);
  }
  runs.sort((a, b) => String(a.runId).localeCompare(String(b.runId)));
  return runs;
}

export function loadRework(repoDir) {
  const dir = path.join(repoDir, '.dgs', 'rework');
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => /^round-\d+\.json$/.test(n));
  } catch {
    return [];
  }
  const rounds = [];
  for (const n of names) {
    const j = readJson(path.join(dir, n));
    if (j && typeof j === 'object') rounds.push({ ...j, round: j.round ?? Number(n.match(/\d+/)[0]) });
  }
  return rounds.sort((a, b) => a.round - b.round);
}

// ---------- 조인 ----------

/**
 * 테스트별로 회차를 이어 붙인다.
 * fixed: 어느 회차에서 실패했고 마지막 회차에서 통과한 것
 * unresolved: 마지막 회차에도 실패한 것 (고쳐졌다가 다시 깨진 것 포함)
 * unverified: 마지막 회차에서 그 검사가 돌지 않아 통과 여부를 알 수 없는 것
 * 회차 번호는 1부터.
 */
export function joinFailures(runs) {
  if (!runs.length) return { fixed: [], unresolved: [], unverified: [] };
  const finalIdx = runs.length - 1;
  const final = runs[finalIdx];
  const byTest = new Map();
  runs.forEach((run, i) => {
    for (const check of run.checks) {
      for (const f of check.failures) {
        if (!f || !f.testId) continue;
        if (!byTest.has(f.testId)) byTest.set(f.testId, { testId: f.testId, checkId: check.id, rounds: new Map() });
        byTest.get(f.testId).rounds.set(i, f);
      }
    }
  });

  const fixed = [];
  const unresolved = [];
  const unverified = [];
  for (const t of byTest.values()) {
    const failIdx = [...t.rounds.keys()].sort((a, b) => a - b);
    const failedInFinal = t.rounds.has(finalIdx);
    // 마지막으로 이어진 실패 구간의 시작
    let start = failIdx.length - 1;
    while (start > 0 && failIdx[start - 1] === failIdx[start] - 1) start--;
    const streak = failIdx.slice(start);
    const latest = t.rounds.get(streak[streak.length - 1]);
    const base = {
      testId: t.testId,
      checkId: t.checkId,
      title: latest.title || t.testId,
      message: latest.message || '',
      foundRound: streak[0] + 1,
      allFailedRounds: failIdx.map((i) => i + 1),
      failures: streak.map((i) => ({ round: i + 1, failure: t.rounds.get(i) })),
    };
    if (failedInFinal) {
      const regressed = failIdx.some((i) => i < streak[0]);
      unresolved.push({ ...base, regressed, failures: [...base.failures].reverse() });
      continue;
    }
    const finalCheck = final.checks.find((c) => c.id === t.checkId);
    if (!finalCheck || finalCheck.status === 'skipped') {
      unverified.push(base);
      continue;
    }
    const passedIdx = streak[streak.length - 1] + 1;
    fixed.push({
      ...base,
      passedRound: passedIdx + 1,
      foundSha: runs[streak[0]].headSha,
      passedSha: runs[passedIdx].headSha,
    });
  }
  const order = (a, b) => a.foundRound - b.foundRound || a.title.localeCompare(b.title);
  return { fixed: fixed.sort(order), unresolved: unresolved.sort(order), unverified: unverified.sort(order) };
}

// ---------- 모델 ----------

export function commitsBetween(repoDir, shaA, shaB) {
  const ok = (s) => typeof s === 'string' && /^[0-9a-f]{4,40}$/i.test(s);
  if (!ok(shaA) || !ok(shaB) || shaA === shaB) return [];
  const out = git(repoDir, ['log', '--oneline', '-n', '10', `${shaA}..${shaB}`]);
  return out ? out.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 10) : [];
}

function pickMedia(candidates, mediaFor) {
  for (const { round, failure } of candidates) {
    const m = mediaFor(failure, round);
    if (m && m.kind !== 'none') return m;
  }
  return { kind: 'none' };
}

function runMs(run) {
  const a = Date.parse(run.startedAt);
  const b = Date.parse(run.finishedAt);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? b - a : 0;
}

export function buildModel({ runs, rework = [], repoDir = '.', commitsFor, mediaFor = () => ({ kind: 'none' }) }) {
  const getCommits = commitsFor || ((a, b) => commitsBetween(repoDir, a, b));
  const final = runs[runs.length - 1];
  const joined = joinFailures(runs);
  const fixed = joined.fixed.map((f) => ({
    title: f.title,
    message: f.message,
    foundRound: f.foundRound,
    passedRound: f.passedRound,
    commits: getCommits(f.foundSha, f.passedSha),
    media: pickMedia(f.failures, mediaFor),
  }));
  const unresolved = joined.unresolved.map((f) => ({
    title: f.title,
    message: f.message,
    foundRound: f.foundRound,
    regressed: f.regressed,
    media: pickMedia(f.failures, mediaFor),
  }));
  const notChecked = [...new Set(final.notChecked)];
  for (const u of joined.unverified) {
    notChecked.push(`"${u.title}": ${u.foundRound}회차에서 실패했고 마지막 회차에서는 해당 검사가 돌지 않아 통과 여부를 모릅니다`);
  }
  const testFilesChanged = runs
    .map((r, i) => ({ round: i + 1, files: r.testFilesChanged }))
    .filter((x) => x.files.length);

  const reworkRounds = rework
    .filter((r) => Array.isArray(r.reasons) && r.reasons.length)
    .map((r) => {
      const t = Date.parse(r.receivedAt);
      const later = runs.map((run, i) => ({ run, round: i + 1 })).filter(({ run }) => Number.isFinite(t) && Date.parse(run.finishedAt) > t);
      const passed = later.find(({ run }) => run.result === 'passed');
      return {
        round: r.round,
        receivedAt: r.receivedAt || '',
        passedRound: passed ? passed.round : null,
        reasons: r.reasons.map((x) => ({ why: x.why || '', fix: x.fix || '', handledBy: x.handledBy || '' })),
      };
    });

  return {
    verdict: final.result === 'passed' && unresolved.length === 0 ? 'passed' : 'open',
    branch: final.branch || '',
    lastSha: String(final.headSha || '').slice(0, 7),
    rounds: runs.length,
    totalMs: runs.reduce((s, r) => s + runMs(r), 0),
    fixed,
    unresolved,
    finalChecks: final.checks.map((c) => ({
      label: c.label || c.id || '',
      status: c.status,
      durationMs: c.durationMs,
      summary: c.summary || '',
    })),
    notChecked,
    testFilesChanged,
    rework: reworkRounds,
  };
}

// ---------- 미디어 ----------

export function ffmpegAvailable() {
  try {
    const r = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', timeout: 10000 });
    return !r.error && r.status === 0;
  } catch {
    return false;
  }
}

export function makeMediaProcessor({ repoDir, reportDir, hasFfmpeg = ffmpegAvailable() }) {
  const mediaDir = path.join(reportDir, 'media');
  const root = path.resolve(repoDir);
  const cache = new Map();
  const resolveIn = (p) => {
    if (!p || typeof p !== 'string') return null;
    const abs = path.resolve(root, p);
    if (abs !== root && !abs.startsWith(root + path.sep)) return null;
    try {
      return fs.statSync(abs).isFile() ? abs : null;
    } catch {
      return null;
    }
  };
  const copyTo = (abs, name) => {
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.copyFileSync(abs, path.join(mediaDir, name));
    return `media/${name}`;
  };
  return function mediaFor(failure, round) {
    const key = `${round}|${failure.testId}|${failure.videoPath}|${failure.screenshotPath}`;
    if (cache.has(key)) return cache.get(key);
    const stem = `r${round}-${crypto.createHash('sha1').update(String(failure.testId)).digest('hex').slice(0, 8)}`;
    let result = { kind: 'none' };
    const video = resolveIn(failure.videoPath);
    if (video) {
      if (hasFfmpeg) {
        fs.mkdirSync(mediaDir, { recursive: true });
        const out = path.join(mediaDir, `${stem}.gif`);
        const r = spawnSync('ffmpeg', ['-y', '-i', video, '-t', '20', '-vf', 'fps=8,scale=720:-1:flags=lanczos', out], { stdio: 'ignore', timeout: 180000 });
        if (!r.error && r.status === 0 && fs.existsSync(out) && fs.statSync(out).size > 0) {
          result = { kind: 'gif', src: `media/${stem}.gif` };
        } else {
          try { fs.rmSync(out, { force: true }); } catch { /* 무시 */ }
        }
      }
      if (result.kind === 'none') result = { kind: 'video', src: copyTo(video, `${stem}${path.extname(video) || '.webm'}`) };
    }
    if (result.kind === 'none') {
      const shot = resolveIn(failure.screenshotPath);
      if (shot) result = { kind: 'image', src: copyTo(shot, `${stem}${path.extname(shot) || '.png'}`) };
    }
    cache.set(key, result);
    return result;
  };
}

// ---------- HTML ----------

export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '-';
  const s = Math.round(ms / 1000);
  if (s < 1) return '1초 미만';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}시간 ${m}분`;
  if (m) return `${m}분 ${sec}초`;
  return `${sec}초`;
}

const STATUS_LABEL = { passed: '통과', failed: '실패', skipped: '건너뜀' };
const HANDLED_LABEL = { agent: '에이전트가 수정', dotio: '도티오에 요청' };

const CSS = `
:root{--bg:#ECEEF0;--line:#DEE0E2;--ink:#202020;--sheet:#fff;--accent:#FF5B22;--muted:rgba(32,32,32,.66)}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:'Pretendard',-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',system-ui,sans-serif;font-size:16px;line-height:1.65;word-break:keep-all;overflow-wrap:anywhere}
header.top{background:var(--ink);color:#fff;padding:56px 20px 48px}
.wrap{max-width:960px;margin:0 auto}
.brand{margin:0 0 20px;font-size:15px;font-weight:600;color:rgba(255,255,255,.7)}
h1{margin:0;font-size:44px;line-height:1.25;font-weight:700}
h1.open{color:var(--accent)}
.sub{margin:10px 0 0;font-size:17px;color:rgba(255,255,255,.72)}
dl.meta{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px;margin:40px 0 0;padding:0}
dl.meta div{min-width:0}
dl.meta dt{font-size:14px;color:rgba(255,255,255,.6)}
dl.meta dd{margin:4px 0 0;font-size:20px;font-weight:600}
main{max-width:960px;margin:0 auto;padding:32px 16px 72px}
section.sheet{background:var(--sheet);border:1px solid var(--line);border-radius:8px;padding:32px;margin:0 0 20px}
h2{margin:0 0 6px;font-size:24px;line-height:1.35;font-weight:700}
.lead{margin:0 0 20px;color:var(--muted);font-size:15px}
.empty{margin:16px 0 0;color:var(--muted)}
.item{border-top:1px solid var(--line);padding:24px 0 4px;margin-top:20px}
.item:first-of-type{margin-top:8px}
.item h3{margin:0;font-size:19px;line-height:1.45;font-weight:700}
.when{margin:4px 0 12px;font-size:15px;color:var(--muted)}
.msg{margin:0 0 16px;padding:14px 16px;background:var(--bg);border-radius:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;line-height:1.6;white-space:pre-wrap}
details.more{margin:-8px 0 16px;font-size:14px;color:var(--muted)}
details.more summary{cursor:pointer}
details.more pre{margin:8px 0 0;padding:14px 16px;background:var(--bg);border-radius:6px;font-size:13px;line-height:1.5;white-space:pre-wrap;word-break:break-word;color:var(--ink)}
.item.bad .msg{background:rgba(255,91,34,.09)}
.item.bad h3,.bad-text{color:var(--accent)}
.media{margin:0 0 16px}
.media img,.media video{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:6px;background:#fff}
.ph{margin:0;padding:28px 16px;border:1px dashed var(--line);border-radius:6px;color:var(--muted);text-align:center;font-size:15px}
.commits{margin:0 0 20px;padding:0;list-style:none;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13.5px}
.commits li{padding:6px 0;border-bottom:1px solid var(--line)}
.commits-title{margin:0 0 4px;font-size:15px;font-weight:600}
.tablewrap{margin:8px 0 0;border:1px solid var(--line);border-radius:6px;overflow:hidden}
table{width:100%;border-collapse:collapse;font-size:15px}
th,td{padding:15px 20px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}
th{background:var(--bg);font-weight:600;font-size:14px}
tr:last-child td{border-bottom:0}
.chip{display:inline-block;padding:2px 10px;border-radius:999px;background:var(--bg);font-size:14px;font-weight:600;white-space:nowrap}
.chip.failed{background:rgba(255,91,34,.12);color:var(--accent)}
.notice{margin:0;padding:18px 20px;background:var(--bg);border-radius:6px}
.notice p{margin:0 0 8px}
.notice ul,.plain{margin:8px 0 0;padding-left:20px}
.plain li{margin:4px 0}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px}
footer{max-width:960px;margin:0 auto;padding:0 16px 48px;color:var(--muted);font-size:14px}
main .pair-block{margin:0 0 32px}
main .pair-block:last-child{margin-bottom:0}
main .pair-block h3{margin:0 0 12px;font-size:19px;line-height:1.45;font-weight:700}
main .pair-block h3 small{font-size:14px;font-weight:500;color:var(--muted);margin-left:6px}
.pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.pair.stack{grid-template-columns:minmax(0,1fr)}
.pair figure{margin:0}
.pair figcaption{font-size:14px;font-weight:700;margin:0 0 8px}
.pair .shot{max-height:720px;overflow:auto;border:1px solid var(--line);border-radius:6px;background:#fff}
.pair img{display:block;width:100%;height:auto}
@media print{
 body{background:#fff}
 .pair .shot{max-height:none;overflow:visible;border:0}
 .pair img{width:auto;max-width:100%;max-height:118mm;margin:0 auto;border:1px solid var(--line)}
 .pair:not(.stack) img,.pair.doc img{max-height:245mm}
 .pair figure{break-inside:avoid}
 .pair-block h3,.pair figcaption{break-after:avoid}
 section.sheet{break-inside:auto}
}
@media (max-width:720px){
 .pair{grid-template-columns:minmax(0,1fr)}
 header.top{padding:40px 16px 36px}
 h1{font-size:34px}
 dl.meta{grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
 section.sheet{padding:24px 16px}
 table,thead,tbody,tr,th,td{display:block;width:100%}
 thead{position:absolute;left:-9999px}
 tr{border-bottom:1px solid var(--line)}
 tr:last-child{border-bottom:0}
 td{border-bottom:0;padding:15px 20px}
 td+td{padding-top:0}
 td[data-label]::before{content:attr(data-label);display:block;font-size:13px;font-weight:600;color:var(--muted)}
}
`;

const NOISE_LINE = /^\s*(at\s|\.\.\.$|#\s|\d+\.\.\d+$|ok\s|not ok\s|---$|duration_ms|stack:|code:|type:|\w+\.(run|start|runInAsyncScope)\b|TestContext\.|Test\.|startSubtestAfterBootstrap|node:internal)/;

const SIGNAL_LINE = /(Error\b|Exception\b|expected|Expected|actual|Actual|FAIL|failed|실패|!==|to equal|to be )/;

export function summarizeMessage(message, maxLines = 3, maxChars = 300) {
  const lines = String(message || '').split('\n').map((l) => l.trim()).filter((l) => l && !NOISE_LINE.test(l));
  const signal = lines.filter((l) => SIGNAL_LINE.test(l));
  const picked = (signal.length ? signal : lines).slice(0, maxLines).join('\n');
  return picked.length > maxChars ? `${picked.slice(0, maxChars)}...` : picked;
}

function renderMessage(message) {
  const full = String(message || '').trim();
  if (!full) return '';
  const short = summarizeMessage(full) || '오류 내용은 아래 기록에 있습니다.';
  const detail = full === short ? '' : `<details class="more"><summary>자세한 오류 기록</summary><pre>${esc(full)}</pre></details>`;
  return `<p class="msg">${esc(short)}</p>${detail}`;
}

function renderMedia(m, title) {
  if (m && m.kind === 'gif') return `<div class="media"><img src="${esc(m.src)}" alt="${esc(`실패한 화면 녹화: ${title}`)}" loading="lazy"></div>`;
  if (m && m.kind === 'video') return `<div class="media"><video controls muted loop playsinline preload="metadata" src="${esc(m.src)}"></video></div>`;
  if (m && m.kind === 'image') return `<div class="media"><img src="${esc(m.src)}" alt="${esc(`실패한 화면: ${title}`)}" loading="lazy"></div>`;
  return '<div class="media"><p class="ph">이 문제에는 화면 녹화가 없습니다</p></div>';
}

function statusChip(s) {
  return `<span class="chip${s === 'failed' ? ' failed' : ''}">${esc(STATUS_LABEL[s] || s || '-')}</span>`;
}

function renderFixed(model) {
  const items = model.fixed.map((f) => {
    const commits = f.commits && f.commits.length
      ? `<p class="commits-title">두 회차 사이의 변경 기록</p><ul class="commits">${f.commits.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
      : '';
    return `<article class="item">
<h3>${esc(f.title)}</h3>
<p class="when">${esc(f.foundRound)}회차에서 발견, ${esc(f.passedRound)}회차에서 통과</p>
${renderMessage(f.message)}
${renderMedia(f.media, f.title)}
${commits}</article>`;
  }).join('');
  return `<section class="sheet" id="fixed">
<h2>고쳐진 문제</h2>
<p class="lead">검증 중에 실패했다가 마지막 회차에서 통과한 테스트입니다. 화면은 실패했던 회차의 녹화입니다.</p>
${items || '<p class="empty">검증 중에 실패했다가 고쳐진 테스트는 없습니다.</p>'}
</section>`;
}

function renderUnresolved(model) {
  const items = model.unresolved.map((f) => `<article class="item bad">
<h3>${esc(f.title)}</h3>
<p class="when">${esc(f.foundRound)}회차부터 마지막 회차까지 실패${f.regressed ? ', 이전에 통과했다가 다시 실패했습니다' : ''}</p>
${renderMessage(f.message)}
${renderMedia(f.media, f.title)}
</article>`).join('');
  return `<section class="sheet" id="unresolved">
<h2>아직 해결 안 된 문제</h2>
<p class="lead">마지막 검증 회차에서도 실패한 테스트입니다.</p>
${items || '<p class="empty">마지막 회차에서 실패한 테스트는 없습니다.</p>'}
</section>`;
}

function renderChecks(model) {
  if (!model.finalChecks.length) return '';
  const rows = model.finalChecks.map((c) => `<tr>
<td data-label="검사">${esc(c.label)}</td>
<td data-label="상태">${statusChip(c.status)}</td>
<td data-label="걸린 시간">${esc(formatDuration(c.durationMs))}</td>
<td data-label="요약">${esc(c.summary)}</td></tr>`).join('');
  return `<section class="sheet" id="checks">
<h2>검사 결과</h2>
<p class="lead">마지막 회차 기준입니다.</p>
${rows ? `<div class="tablewrap"><table><thead><tr><th>검사</th><th>상태</th><th>걸린 시간</th><th>요약</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="empty">기록된 검사가 없습니다.</p>'}
</section>`;
}

function renderNotChecked(model) {
  const body = model.notChecked.length
    ? `<ul class="plain">${model.notChecked.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`
    : '<p class="empty">확인하지 못한 항목은 기록되지 않았습니다.</p>';
  return `<section class="sheet" id="not-checked">
<h2>확인하지 않은 것</h2>
<p class="lead">이번 검증이 돌리지 못한 검사입니다. 통과했다는 말에 이 부분은 들어 있지 않습니다.</p>
${body}
</section>`;
}

function renderTestFiles(model) {
  if (!model.testFilesChanged.length) return '';
  const groups = model.testFilesChanged.map((g) => `<p><strong>${esc(g.round)}회차</strong></p><ul class="mono">${g.files.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`).join('');
  return `<section class="sheet" id="test-files">
<h2>테스트 파일 변경</h2>
<div class="notice">
<p>작업 중 테스트 파일이 바뀌었습니다. 검토하는 사람은 통과시키려고 테스트를 약하게 고친 것은 아닌지 이 파일들을 확인해야 합니다.</p>
${groups}
</div>
</section>`;
}

function renderRework(model) {
  if (!model.rework.length) return '';
  const rows = model.rework.flatMap((r) => r.reasons.map((x) => {
    const done = r.passedRound
      ? `<span class="chip">${esc(r.passedRound)}회차에서 통과</span>`
      : '<span class="chip failed">이후 통과한 회차 없음</span>';
    return `<tr>
<td data-label="거절 사유">${esc(x.why)}<div class="when">${esc(r.round)}번째 판정</div></td>
<td data-label="고치는 방법">${esc(x.fix)}</td>
<td data-label="처리 담당">${esc(HANDLED_LABEL[x.handledBy] || x.handledBy)}</td>
<td data-label="이후 검증">${done}</td></tr>`;
  })).join('');
  return `<section class="sheet" id="rework">
<h2>거절 사유별 대응</h2>
<p class="lead">판정에서 거절된 사유와, 그 뒤 검증 회차가 통과했는지 기록입니다.</p>
<div class="tablewrap"><table><thead><tr><th>거절 사유</th><th>고치는 방법</th><th>처리 담당</th><th>이후 검증</th></tr></thead><tbody>${rows}</tbody></table></div>
</section>`;
}

// 화면 비교 기록의 이미지를 보고서 폴더로 복사하고 보고서가 쓸 상대 경로를 돌려준다.
export function collectCompare(repoDir, branch, reportDir) {
  const dir = compareDir(repoDir, branch);
  const out = [];
  for (const e of loadCompare(repoDir, branch)) {
    const src = { before: path.join(dir, e.files?.before || ''), after: path.join(dir, e.files?.after || '') };
    if (!fs.existsSync(src.before) || !fs.existsSync(src.after) || !e.files?.before || !e.files?.after) continue;
    const media = path.join(reportDir, 'media', 'compare');
    fs.mkdirSync(media, { recursive: true });
    for (const side of ['before', 'after']) fs.copyFileSync(src[side], path.join(media, e.files[side]));
    out.push({ label: e.label, viewport: e.viewport, focused: Boolean(e.selector), document: Boolean(e.document), before: `media/compare/${e.files.before}`, after: `media/compare/${e.files.after}` });
  }
  // 문서(견적서 PDF 등)와 바뀐 영역만 찍은 것이 먼저 오고, 전체 화면은 뒤에 온다.
  const first = (e) => e.document || e.focused;
  return [...out.filter(first), ...out.filter((e) => !first(e))];
}

function renderCompare(model) {
  const pairs = model.compare || [];
  if (!pairs.length) return '';
  const size = (p) => (p.document ? '문서' : p.viewport === 'mobile' ? '모바일' : '데스크톱');
  const blocks = pairs.map((p) => `<div class="pair-block">
<h3>${esc(p.label)}<small>${esc(size(p))}</small></h3>
<div class="pair${p.focused || p.document ? ' stack' : ''}${p.document ? ' doc' : ''}">
<figure><figcaption>바뀌기 전 (AS-IS)</figcaption><div class="shot"><img src="${esc(p.before)}" alt="${esc(`바뀌기 전: ${p.label}`)}" loading="lazy"></div></figure>
<figure><figcaption>바뀐 뒤 (TO-BE)</figcaption><div class="shot"><img src="${esc(p.after)}" alt="${esc(`바뀐 뒤: ${p.label}`)}" loading="lazy"></div></figure>
</div>
</div>`).join('\n');
  return `<section class="sheet" id="compare">
<h2>바뀐 화면</h2>
${blocks}
</section>`;
}

// 검증을 아직 돌리지 않고 화면 비교만 있을 때의 보고서 모델.
export function compareOnlyModel(branch, shipping = null) {
  // 이 PC 에서 검증을 돌린 기록이 없다는 뜻이지, 검사를 안 했다는 뜻이 아니다. 판정 결과는 머리글의 DGS 판정 줄에 있다.
  const notChecked = shipping ? [] : ['이 PC에 검증 기록이 없고 GitHub 판정 결과도 읽지 못했습니다. 화면 비교만 담았습니다.'];
  return { verdict: 'compare-only', branch: branch || '', lastSha: '', rounds: 0, totalMs: 0, fixed: [], unresolved: [], finalChecks: [], notChecked, testFilesChanged: [], rework: [] };
}

export function renderHtml(model) {
  const passed = model.verdict === 'passed';
  const compareOnly = model.verdict === 'compare-only';
  const verdict = compareOnly ? `화면 ${(model.compare || []).length}곳이 바뀌었습니다` : passed ? '통과' : '아직 해결 안 됨';
  const sub = compareOnly
    ? '바뀌기 전(AS-IS)과 바뀐 뒤(TO-BE)를 나란히 담았습니다.'
    : passed ? '마지막 검증 회차의 모든 검사가 통과했습니다.' : `마지막 검증 회차에서 해결되지 않은 문제가 ${model.unresolved.length}건 있습니다.`;
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DOTIO 검증 보고서</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
<style>${CSS}</style>
</head>
<body>
<header class="top"><div class="wrap">
<p class="brand">◆ DOTIO 검증 보고서</p>
<h1 class="${passed || compareOnly ? 'ok' : 'open'}">${esc(verdict)}</h1>
<p class="sub">${esc(sub)}</p>
<dl class="meta">
<div><dt>브랜치</dt><dd>${esc(model.branch || '-')}</dd></div>
${shippingLines(model.shipping).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('\n')}
${compareOnly ? '' : `<div><dt>마지막 검증 커밋</dt><dd class="mono">${esc(model.lastSha || '-')}</dd></div>
<div><dt>검증 횟수</dt><dd>${esc(model.rounds)}회</dd></div>
<div><dt>총 소요 시간</dt><dd>${esc(formatDuration(model.totalMs))}</dd></div>`}
</dl>
</div></header>
<main>
${renderCompare(model)}
${compareOnly ? '' : renderFixed(model)}
${compareOnly ? '' : renderUnresolved(model)}
${renderChecks(model)}
${compareOnly && !model.notChecked.length ? '' : renderNotChecked(model)}
${compareOnly ? '' : renderTestFiles(model)}
${compareOnly ? '' : renderRework(model)}
</main>
<footer>이 보고서는 검증 실행 기록에서 자동으로 만들어졌습니다. 사람이나 AI가 쓴 설명은 들어 있지 않습니다.</footer>
</body>
</html>
`;
}

// ---------- 판정·병합·배포 상태 ----------

// 이 PC 의 검증 기록과 별개로, GitHub 에 남은 이 브랜치의 PR, DGS 판정, 운영 배포 브랜치 포함 여부를 읽는다.
// gh 나 네트워크가 없으면 null 을 돌려주고 보고서는 그 줄을 생략한다.
// PATH 의 gh 가 GitHub CLI 가 아닌 경우가 있어(npm 의 같은 이름 패키지) 흔한 설치 위치도 차례로 시도한다.
const GH_CANDIDATES = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh'];
function runGh(repoDir, args) {
  for (const bin of GH_CANDIDATES) {
    const r = spawnSync(bin, args, { cwd: repoDir, encoding: 'utf8', timeout: 20000 });
    if (r.status === 0 && /^\s*\[/.test(r.stdout || '')) return r;
  }
  return null;
}

export function shippingStatus(repoDir, branch, { gh = (args) => runGh(repoDir, args), gitRun = (args) => git(repoDir, args) } = {}) {
  if (!branch) return null;
  const r = gh(['pr', 'list', '--head', branch, '--state', 'all', '--limit', '1', '--json', 'number,state,mergedAt,mergeCommit,statusCheckRollup']);
  if (!r || r.status !== 0) return null;
  let pr;
  try {
    [pr] = JSON.parse(r.stdout || '[]');
  } catch {
    return null;
  }
  if (!pr) return null;
  const judge = (pr.statusCheckRollup || []).find((c) => c.name === 'DGS 판정');
  const conclusion = judge ? String(judge.conclusion || judge.status || '').toUpperCase() : '';
  let release = null;
  const oid = pr.mergeCommit && pr.mergeCommit.oid;
  if (pr.state === 'MERGED' && oid) {
    gitRun(['fetch', '-q', 'origin', '+refs/heads/releases/*:refs/remotes/origin/releases/*']);
    const out = gitRun(['branch', '-r', '--contains', oid, '--list', 'origin/releases/*']) || '';
    const names = out.split('\n').map((l) => l.trim().replace(/^origin\//, '')).filter(Boolean).sort();
    release = names[0] || null;
  }
  return {
    number: pr.number,
    state: pr.state,
    mergedAt: pr.mergedAt || null,
    judge: conclusion === 'SUCCESS' ? 'passed' : conclusion === 'FAILURE' ? 'failed' : judge ? 'pending' : null,
    release,
  };
}

const kstDate = (iso) => new Date(Date.parse(iso) + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');

export function shippingLines(st) {
  if (!st) return [];
  const prLine = st.state === 'MERGED' ? `#${st.number} 병합됨 (${kstDate(st.mergedAt)})` : st.state === 'CLOSED' ? `#${st.number} 닫힘` : `#${st.number} 판정 대기`;
  const judge = { passed: '통과', failed: st.state === 'MERGED' ? '통과 못 함, 도티오가 확인 후 병합' : '다시 고치는 중', pending: '진행 중' }[st.judge] || '기록 없음';
  const deploy = st.release ? `운영 반영됨 (${st.release})` : st.state === 'MERGED' ? '다음 운영 배포 때 나감' : '아직';
  return [['PR', prLine], ['DGS 판정', judge], ['운영 배포', deploy]];
}

// ---------- 한 파일 ----------

const MIME = { '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.webm': 'video/webm', '.mp4': 'video/mp4' };

// index.html 하나만 보내도 이미지가 보이도록 media/ 파일을 data URI 로 넣는다.
export function inlineMedia(html, reportDir) {
  return html.replace(/src="(media\/[^"]+)"/g, (whole, rel) => {
    const file = path.join(reportDir, rel.replace(/&amp;/g, '&'));
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type || !fs.existsSync(file)) return whole;
    return `src="data:${type};base64,${fs.readFileSync(file).toString('base64')}"`;
  });
}

// ---------- PDF ----------

// 슬랙이나 메일로 그대로 보낼 수 있게 이미지가 들어간 PDF 한 파일로도 만든다. 고객 저장소의 playwright 를 쓴다.
const PDF_SCRIPT = `
import { createRequire } from 'node:module';
import path from 'node:path';
const req = createRequire(path.join(process.cwd(), 'package.json'));
const load = (name) => { try { return req(name); } catch { return null; } };
const { chromium } = load('playwright') || load('@playwright/test') || (() => { throw new Error('playwright 또는 @playwright/test 를 찾지 못했습니다'); })();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(process.env.DGS_HTML, { waitUntil: 'networkidle' });
  await page.evaluate(() => Promise.all([...document.images].map((img) => (img.loading = 'eager', img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })))));
  await page.pdf({ path: process.env.DGS_PDF, format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' } });
} finally {
  await browser.close();
}
`;

export function writePdf({ repoDir, htmlFile, pdfFile, run = spawnSync }) {
  const cwd = findPlaywrightDir(repoDir, (loadConfig(repoDir) || {}).compare?.playwrightDir);
  const env = { ...process.env, DGS_HTML: pathToFileURL(htmlFile).href, DGS_PDF: pdfFile };
  const r = run(process.execPath, ['--input-type=module', '-e', PDF_SCRIPT], { cwd, env, encoding: 'utf8', timeout: 180000 });
  return r.status === 0 && fs.existsSync(pdfFile);
}

// ---------- CLI ----------

function parseArgs(argv) {
  const o = { repo: process.cwd(), open: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') o.repo = argv[++i] || o.repo;
    else if (argv[i] === '--open') o.open = true;
  }
  return o;
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const repoDir = path.resolve(opts.repo);
  const branch = currentBranch(repoDir);
  let runs = loadRuns(repoDir, { branch });
  const shipping = shippingStatus(repoDir, branch);
  const hasCompare = loadCompare(repoDir, branch).length > 0;
  if (!runs.length && !hasCompare) {
    const any = loadRuns(repoDir).length;
    console.error(any
      ? `◆ DOTIO 현재 브랜치(${branch})의 검증 기록이 없습니다. 먼저 검증을 실행하세요.`
      : '◆ DOTIO 검증 기록이 없습니다. 먼저 검증을 실행하세요.');
    return 1;
  }
  const reportDir = path.join(repoDir, '.dgs', 'report');
  fs.rmSync(path.join(reportDir, 'media'), { recursive: true, force: true });
  fs.mkdirSync(reportDir, { recursive: true });
  const model = runs.length
    ? buildModel({ runs, rework: loadRework(repoDir), repoDir, mediaFor: makeMediaProcessor({ repoDir, reportDir }) })
    : compareOnlyModel(branch, shipping);
  model.compare = collectCompare(repoDir, branch, reportDir);
  model.shipping = shipping;
  const file = path.join(reportDir, 'index.html');
  fs.writeFileSync(file, inlineMedia(renderHtml(model), reportDir));
  console.log(`◆ DOTIO 보고서를 만들었습니다: ${file}`);
  const pdf = path.join(reportDir, 'report.pdf');
  fs.rmSync(pdf, { force: true });
  if (writePdf({ repoDir, htmlFile: file, pdfFile: pdf })) console.log(`◆ DOTIO 공유용 PDF(이미지 포함 한 파일, 슬랙·메일에 그대로 올림): ${pdf}`);
  else console.log('◆ DOTIO 공유용 PDF는 만들지 못했습니다(이 저장소에 playwright 가 없음). index.html 은 이미지가 들어간 한 파일이라 그대로 보내면 됩니다.');
  if (opts.open) {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', file] : [file];
    spawnSync(cmd, args, { stdio: 'ignore' });
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = main();
}
