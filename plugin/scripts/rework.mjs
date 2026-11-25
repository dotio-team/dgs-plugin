#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tag, dim } from './lib/brand.mjs';
import { findConfigRoot, isGitRepo, listRework, writeJson, CONFIG_FILE } from './lib/repo.mjs';

const BLOCK = /<!--\s*dgs-verdict\s*([\s\S]*?)-->/g;

function isVerdict(v) {
  return Boolean(v) && typeof v === 'object' && (v.verdict === 'approved' || v.verdict === 'rejected') && (v.reasons === undefined || Array.isArray(v.reasons));
}

export function extractBlocks(body) {
  const out = [];
  const text = String(body || '');
  BLOCK.lastIndex = 0;
  let m;
  while ((m = BLOCK.exec(text))) {
    let value = null;
    try {
      value = JSON.parse(m[1].trim());
    } catch {
      value = null;
    }
    out.push(isVerdict(value) ? { ok: true, verdict: { ...value, reasons: value.reasons || [] } } : { ok: false });
  }
  return out;
}

export function parseVerdict(comments) {
  const list = (Array.isArray(comments) ? comments : [])
    .map((c, i) => ({ c, i, t: Date.parse((c && (c.createdAt || c.updatedAt)) || '') }))
    .sort((a, b) => (Number.isFinite(a.t) && Number.isFinite(b.t) && a.t !== b.t ? a.t - b.t : a.i - b.i));
  let latest = null;
  for (const { c } of list) {
    for (const block of extractBlocks(c && c.body)) latest = block;
  }
  if (!latest) return { verdict: null, error: 'none' };
  if (!latest.ok) return { verdict: null, error: 'malformed' };
  return { verdict: latest.verdict, error: null };
}

function ghPrView(root) {
  const r = spawnSync('gh', ['pr', 'view', '--json', 'comments,number'], { cwd: root, encoding: 'utf8', timeout: 30000 });
  if (r.error && r.error.code === 'ENOENT') return { error: 'GitHub CLI(gh)가 설치되어 있지 않아 판정 결과를 가져올 수 없습니다.', code: 1 };
  if (r.error) return { error: '판정 결과를 가져오지 못했습니다(gh 실행 실패).', code: 1 };
  if (r.status !== 0) {
    const err = String(r.stderr || '');
    if (/no pull requests found|no open pull requests/i.test(err)) return { error: '이 브랜치에 열린 PR이 없습니다.', code: 0 };
    if (/auth|login|token/i.test(err)) return { error: 'GitHub 로그인이 필요합니다. 도티오에 알려 주세요.', code: 1 };
    return { error: `판정 결과를 가져오지 못했습니다: ${err.trim().split('\n')[0] || '알 수 없는 오류'}`, code: 1 };
  }
  try {
    return { data: JSON.parse(r.stdout) };
  } catch {
    return { error: 'gh 출력이 JSON이 아닙니다.', code: 1 };
  }
}

function nextRound(root, verdict) {
  const n = Number(verdict.round);
  if (Number.isInteger(n) && n > 0) return n;
  const rounds = listRework(root);
  return rounds.length ? rounds[rounds.length - 1].round + 1 : 1;
}

export function formatReasons(verdict, round) {
  const reasons = verdict.reasons || [];
  const lines = [tag(`판정 거절, ${round}회차 사유 ${reasons.length}건`)];
  const groups = [
    ['agent', '에이전트가 고칠 것'],
    ['dotio', '도티오에 요청할 것'],
  ];
  const known = new Set(groups.map((g) => g[0]));
  const other = reasons.filter((r) => !known.has(r.handledBy));
  for (const [key, title] of groups) {
    const items = reasons.filter((r) => r.handledBy === key).concat(key === 'agent' ? other : []);
    if (!items.length) continue;
    lines.push('');
    lines.push(`  ${title} (${items.length}건)`);
    items.forEach((r, i) => {
      const where = r.file ? `${r.file}${r.line ? `:${r.line}` : ''}` : '';
      const head = `${i + 1}. ${r.why || r.id || '사유 없음'}`;
      lines.push(`    ${head}`);
      if (where) lines.push(dim(`       위치: ${where}`));
      if (r.fix) lines.push(dim(`       고치는 법: ${r.fix}`));
    });
  }
  return lines.join('\n');
}

export function main(argv = process.argv.slice(2)) {
  const root = findConfigRoot(process.cwd());
  if (!root) {
    console.log(tag(`${CONFIG_FILE}이 없습니다. DGS가 설치된 저장소에서 실행하세요.`));
    return 2;
  }
  if (!isGitRepo(root)) {
    console.log(tag('git 저장소가 아니어서 PR을 찾을 수 없습니다.'));
    return 2;
  }
  let data;
  const jsonArg = argv.indexOf('--json');
  if (jsonArg >= 0 && argv[jsonArg + 1]) {
    try {
      data = JSON.parse(fs.readFileSync(path.resolve(argv[jsonArg + 1]), 'utf8'));
    } catch {
      console.log(tag('--json 파일을 읽을 수 없습니다.'));
      return 2;
    }
  } else {
    const res = ghPrView(root);
    if (res.error) {
      console.log(tag(res.error));
      return res.code;
    }
    data = res.data;
  }

  const { verdict, error } = parseVerdict(data && data.comments);
  if (error === 'none') {
    console.log(tag(`PR${data && data.number ? ` #${data.number}` : ''}에 아직 판정 결과가 없습니다.`));
    return 0;
  }
  if (error === 'malformed') {
    console.log(tag('최신 판정 결과를 읽을 수 없습니다. 도티오에 알려 주세요.'));
    return 1;
  }
  if (verdict.verdict === 'approved') {
    console.log(tag('판정 통과. 고칠 사유가 없습니다.'));
    return 0;
  }
  const round = nextRound(root, verdict);
  const file = path.join(root, '.dgs', 'rework', `round-${round}.json`);
  writeJson(file, { ...verdict, receivedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') });
  console.log(formatReasons(verdict, round));
  console.log('');
  console.log(dim(`  저장: ${path.relative(root, file)}`));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.log(tag(`거절 사유를 가져오지 못했습니다: ${String((e && e.message) || e).split('\n')[0]}`));
    process.exitCode = 1;
  }
}
