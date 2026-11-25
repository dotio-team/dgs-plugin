import fs from 'node:fs';
import path from 'node:path';
import { gitRaw, headSha, resolveBase, untrackedFiles } from './repo.mjs';

const LOCK_RE = /(^|[-_.])lockb?([-_.]|$)/i;

export function skipForSize(file) {
  if (file === '.dgs' || file.startsWith('.dgs/')) return true;
  // DGS 설치가 만드는 파일은 사용자의 작업 크기가 아니다.
  if (file === 'dgs.config.json' || file === '.gitignore' || file.startsWith('.claude/')) return true;
  return LOCK_RE.test(path.posix.basename(file));
}

export function parseNumstatZ(out) {
  const parts = String(out || '').split('\0');
  const rows = [];
  let i = 0;
  while (i < parts.length) {
    const head = parts[i];
    if (!head) {
      i++;
      continue;
    }
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(head);
    if (!m) {
      i++;
      continue;
    }
    let file = m[3];
    i++;
    if (file === '') {
      file = parts[i + 1];
      i += 2;
    }
    rows.push({ added: m[1], deleted: m[2], file });
  }
  return rows;
}

function countLines(buf) {
  if (!buf.length) return 0;
  let n = 0;
  for (const b of buf) if (b === 10) n++;
  return buf[buf.length - 1] === 10 ? n : n + 1;
}

export function changeSize(root, baseBranch) {
  const base = resolveBase(root, baseBranch);
  let args;
  if (base) args = ['diff', '--numstat', '-z', base.mergeBase, '--'];
  else if (headSha(root)) args = ['diff', '--numstat', '-z', 'HEAD', '--'];
  else args = ['diff', '--numstat', '-z', '--cached', '--'];
  const files = new Set();
  let lines = 0;
  for (const row of parseNumstatZ(gitRaw(root, args))) {
    if (skipForSize(row.file) || row.added === '-' || row.deleted === '-') continue;
    files.add(row.file);
    lines += Number(row.added) + Number(row.deleted);
  }
  for (const f of untrackedFiles(root)) {
    if (skipForSize(f) || files.has(f)) continue;
    let buf;
    try {
      buf = fs.readFileSync(path.join(root, f));
    } catch {
      continue;
    }
    if (buf.subarray(0, 8000).includes(0)) continue;
    files.add(f);
    lines += countLines(buf);
  }
  return { files: files.size, lines };
}

export function thresholds(config) {
  const e = (config && config.mode && config.mode.escalate) || {};
  const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  return { files: num(e.files, 3), lines: num(e.lines, 80) };
}

export function overThreshold(size, th) {
  return size.files >= th.files || size.lines >= th.lines;
}
