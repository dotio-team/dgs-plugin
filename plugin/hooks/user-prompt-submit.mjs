#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLUGIN_ROOT, readStdinJson, findConfigRoot, loadConfig, markMode, sessionMode, shellQuote } from '../scripts/lib/repo.mjs';

export const MODE_COMMAND = '/dgs:dgs-mode';

export function modeCommand(pluginRoot, choice, sessionId) {
  const cmd = `node ${shellQuote(path.join(pluginRoot, 'scripts', 'mode.mjs'))} ${choice}`;
  return sessionId ? `${cmd} --session ${sessionId}` : cmd;
}

export function choiceQuestion() {
  return '질문: "이 작업은 규모가 큰 편입니다. 어떻게 진행할까요?" 선택지 1 "DGS Mode로 진행 (추천)": 단계별 확인과 증거를 남기며 진행, 시간이 더 걸림. 선택지 2 "바로 진행": 빠르게 처리, 끝나면 기본 검증만.';
}

export function gateText(pluginRoot, sessionId) {
  const skill = path.join(pluginRoot, 'skills', 'dgs-mode', 'SKILL.md');
  return [
    '[DGS] 먼저 이 요청이 쉬운 일인지 판단하세요. 아래 중 하나라도 해당하면 큰 작업입니다: 파일 2개 이상을 바꿀 것 같다, 데이터 구조·저장 방식·API 모양이 바뀐다, 원인을 모르는 버그다, 계산·결제·예약·권한 로직을 건드린다, 새 화면이나 새 흐름을 만든다, 요청이 모호해서 해석이 둘 이상이다.',
    `큰 작업이면 작업을 시작하기 전에 AskUserQuestion으로 한 번만 한국어로 물으세요. ${choiceQuestion()}`,
    `고른 결과는 바로 기록하세요. DGS Mode: ${modeCommand(pluginRoot, 'mode', sessionId)} , 바로 진행: ${modeCommand(pluginRoot, 'fast', sessionId)}`,
    `DGS Mode를 고르면 Read 도구로 ${skill} 를 열고 그대로 따르세요(Skill 도구는 이 스킬을 열지 못합니다).`,
    '질문 도구가 없는 실행(-p)에서는 묻지 말고 DGS Mode로 진행하세요.',
    '쉬운 일이거나 "바로 진행"을 고르면 바로 처리하고 끝에 검증만 하세요.',
  ].join('\n');
}

export function promptDecision({ prompt, session }) {
  const text = String(prompt || '').trim();
  if (!text) return 'skip';
  if (text === MODE_COMMAND || text.startsWith(`${MODE_COMMAND} `) || text.startsWith(`${MODE_COMMAND}\n`)) return 'mark';
  if (text.startsWith('/')) return 'skip';
  if (session && session.active) return 'skip';
  return 'gate';
}

export function main() {
  const input = readStdinJson();
  const root = findConfigRoot(input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (!root || !loadConfig(root)) return 0;
  const sessionId = input.session_id || null;
  const decision = promptDecision({ prompt: input.prompt, session: sessionMode(root, sessionId) });
  if (decision === 'mark') {
    try {
      markMode(root, sessionId, { choice: 'mode', active: true });
    } catch {}
    return 0;
  }
  if (decision !== 'gate') return 0;
  const pluginRoot = process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: gateText(pluginRoot, sessionId) } }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch {
    process.exitCode = 0;
  }
}
