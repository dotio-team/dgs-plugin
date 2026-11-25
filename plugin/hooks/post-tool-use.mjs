#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLUGIN_ROOT, readStdinJson, findConfigRoot, loadConfig, isGitRepo, markMode, sessionMode } from '../scripts/lib/repo.mjs';
import { changeSize, thresholds, overThreshold } from '../scripts/lib/size.mjs';
import { choiceQuestion, modeCommand } from './user-prompt-submit.mjs';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const MODE_SKILL = path.join('skills', 'dgs-mode', 'SKILL.md');

export function isModeSkill(file, cwd) {
  if (!file) return false;
  const abs = path.resolve(cwd || process.cwd(), String(file));
  return abs.endsWith(path.sep + MODE_SKILL);
}

export function escalateText(pluginRoot, sessionId) {
  const skill = path.join(pluginRoot, 'skills', 'dgs-mode', 'SKILL.md');
  return [
    '[DGS] 변경이 처음 판단보다 커졌습니다. 다음 작업 전에 사용자에게 AskUserQuestion으로 진행 방식을 한 번 물어보세요.',
    choiceQuestion(),
    `고른 결과는 바로 기록하세요. DGS Mode: ${modeCommand(pluginRoot, 'mode', sessionId)} , 바로 진행: ${modeCommand(pluginRoot, 'fast', sessionId)}`,
    `DGS Mode를 고르면 Read 도구로 ${skill} 를 열고, 지금까지 한 변경을 그 플레이북 기준으로 점검한 뒤 이어서 진행하세요.`,
    '질문 도구가 없는 실행(-p)에서는 묻지 말고 DGS Mode로 진행하세요.',
  ].join('\n');
}

export function postToolUse(input, root, config, pluginRoot = process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT) {
  const sessionId = input.session_id || null;
  const tool = input.tool_name;
  const toolInput = input.tool_input || {};
  if (input.agent_id) return null;
  if (tool === 'Read') {
    if (isModeSkill(toolInput.file_path, input.cwd)) markMode(root, sessionId, { active: true, choice: 'mode' });
    return null;
  }
  if (!EDIT_TOOLS.has(tool)) return null;
  if (!toolInput.file_path && !toolInput.notebook_path) return null;
  let session = sessionMode(root, sessionId);
  if (!session || !session.edited) session = markMode(root, sessionId, { edited: true });
  if (session && (session.active || session.escalated)) return null;
  if (!isGitRepo(root)) return null;
  if (!overThreshold(changeSize(root, config.baseBranch), thresholds(config))) return null;
  markMode(root, sessionId, { escalated: true });
  return escalateText(pluginRoot, sessionId);
}

export function main() {
  const input = readStdinJson();
  const root = findConfigRoot(input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (!root) return 0;
  const config = loadConfig(root);
  if (!config) return 0;
  const additionalContext = postToolUse(input, root, config);
  if (!additionalContext) return 0;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch {
    process.exitCode = 0;
  }
}
