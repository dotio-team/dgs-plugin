#!/usr/bin/env node
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  readStdinJson,
  findConfigRoot,
  loadConfig,
  isGitRepo,
  changedFiles,
  stateFingerprint,
  readState,
  updateState,
  scriptCommand,
  markMode,
  sessionMode,
  PLUGIN_ROOT,
} from '../scripts/lib/repo.mjs';
import { changeSize, thresholds, overThreshold } from '../scripts/lib/size.mjs';
import { choiceQuestion, modeCommand } from './user-prompt-submit.mjs';

export function modeGate({ session, size, thresholds: th, pluginRoot = PLUGIN_ROOT, sessionId = null }) {
  if (!overThreshold(size, th)) return null;
  // 이 세션에서 파일을 고친 적이 없으면 묻지 않는다(이전부터 있던 변경 때문에 막지 않기 위함).
  if (!session || !session.edited) return null;
  if (session && (session.choice || session.active || session.stopAsked)) return null;
  return modeGateReason(pluginRoot, sessionId);
}

export function modeGateReason(pluginRoot, sessionId) {
  return [
    '[DGS] 규모가 큰 작업인데 진행 방식을 묻지 않았습니다. 아직 끝내지 마세요.',
    `1. AskUserQuestion으로 사용자에게 한 번 물어보세요. ${choiceQuestion()}`,
    `2. 고른 결과를 기록합니다. DGS Mode: ${modeCommand(pluginRoot, 'mode', sessionId)} , 바로 진행: ${modeCommand(pluginRoot, 'fast', sessionId)}`,
    `3. DGS Mode를 고르면 Read 도구로 ${pluginRoot}/skills/dgs-mode/SKILL.md 를 열고 지금까지 한 변경을 그 기준으로 점검합니다. 질문 도구가 없는 실행(-p)이면 묻지 말고 DGS Mode로 점검합니다.`,
  ].join('\n');
}

export function decideStop({ stopHookActive, hasChanges, fingerprint, state }) {
  if (stopHookActive) return { block: false, why: 'stop-hook-active' };
  if (!hasChanges) return { block: false, why: 'no-changes' };
  const last = state.lastVerify;
  if (last && last.fingerprint === fingerprint && last.result === 'passed') return { block: false, why: 'verified' };
  if (state.lastStopBlock && state.lastStopBlock.fingerprint === fingerprint) return { block: false, why: 'already-told' };
  if (last && last.fingerprint === fingerprint) return { block: true, why: 'failed' };
  return { block: true, why: 'unverified' };
}

export function blockReason(why) {
  const verify = scriptCommand('verify.mjs');
  const report = scriptCommand('report.mjs');
  const head = why === 'failed'
    ? '[DGS] 지금 상태로 돌린 검증이 실패했습니다. 아직 끝내지 마세요.'
    : '[DGS] 마지막 검증 이후 바뀐 내용이 있습니다. 아직 끝내지 마세요.';
  return [
    head,
    `1. 검증을 돌립니다: ${verify}`,
    '2. 실패한 검사가 있으면 원인을 고치고 통과할 때까지 1번을 다시 돌립니다. 테스트를 지우거나 약하게 바꾸지 않습니다.',
    `3. 보고서를 다시 만듭니다: ${report}`,
    '4. 사용자에게 결과를 쉬운 한국어로 짧게 알립니다. 끝내 고칠 수 없으면 무엇이 막혔는지 그대로 말합니다.',
  ].join('\n');
}

export function main() {
  const input = readStdinJson();
  const root = findConfigRoot(input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (!root) return 0;
  const config = loadConfig(root);
  if (!config || !isGitRepo(root)) return 0;
  if (input.stop_hook_active === true) return 0;
  const { files } = changedFiles(root, config.baseBranch);
  if (!files.length) return 0;
  const sessionId = input.session_id || null;
  try {
    const pluginRoot = process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT;
    const reason = modeGate({ session: sessionMode(root, sessionId), size: changeSize(root, config.baseBranch), thresholds: thresholds(config), pluginRoot, sessionId });
    if (reason) {
      markMode(root, sessionId, { stopAsked: true });
      process.stdout.write(JSON.stringify({ decision: 'block', reason }));
      return 0;
    }
  } catch {}
  const fingerprint = stateFingerprint(root);
  const state = readState(root);
  const decision = decideStop({ stopHookActive: false, hasChanges: true, fingerprint, state });
  if (!decision.block) return 0;
  try {
    updateState(root, { lastStopBlock: { fingerprint, at: new Date().toISOString(), why: decision.why } });
  } catch {}
  process.stdout.write(JSON.stringify({ decision: 'block', reason: blockReason(decision.why) }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch {
    process.exitCode = 0;
  }
}
