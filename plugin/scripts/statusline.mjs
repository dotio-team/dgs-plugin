#!/usr/bin/env node
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  readStdinJson,
  findConfigRoot,
  findWorkspace,
  loadConfig,
  isGitRepo,
  currentBranch,
  changedFiles,
  stateFingerprint,
  readState,
  pendingRework,
  sessionMode,
} from './lib/repo.mjs';
import { useColor } from './lib/brand.mjs';
import { deployStatusLines } from './lib/deploy-status.mjs';

export function statusText({ pending, hasChanges, fingerprint, state }) {
  if (pending) {
    const n = Array.isArray(pending.verdict.reasons) ? pending.verdict.reasons.length : 0;
    return `거절 사유 ${n}건`;
  }
  if (!hasChanges) return '변경 없음';
  const last = state.lastVerify;
  if (last && last.fingerprint === fingerprint) return last.result === 'passed' ? '검증 통과' : '검증 실패';
  return '검증 필요';
}

export function main() {
  const input = readStdinJson();
  const dir = (input.workspace && (input.workspace.current_dir || input.workspace.project_dir)) || input.cwd || process.cwd();
  const root = findConfigRoot(dir);
  const config = root ? loadConfig(root) : null;
  if (process.env.NO_COLOR === undefined && process.env.FORCE_COLOR === undefined) process.env.FORCE_COLOR = '1';
  if (!config || !isGitRepo(root)) {
    const ws = findWorkspace(dir);
    if (ws) process.stdout.write(`${useColor() ? '\x1b[1mDOTIO 작업 공간\x1b[0m' : 'DOTIO 작업 공간'} · ${ws.customer} · 새 작업(설정 전)\n`);
    return 0;
  }
  const branch = currentBranch(root) || '(브랜치 없음)';
  const pending = pendingRework(root, branch);
  const { files } = changedFiles(root, config.baseBranch);
  const hasChanges = files.length > 0;
  const fingerprint = hasChanges && !pending ? stateFingerprint(root) : null;
  const status = statusText({ pending, hasChanges, fingerprint, state: readState(root) });
  const on = useColor() ? '\x1b[38;2;255;91;34m\x1b[1mDOTIO ON\x1b[0m' : 'DOTIO ON';
  const session = sessionMode(root, input.session_id);
  const mode = session && session.active ? ' · DGS Mode' : '';
  const deploy = deployStatusLines(root, Date.now());
  const lines = [`${on}${mode} · ${branch} · ${status}`, ...(deploy || [])];
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch {
    process.exitCode = 0;
  }
}
