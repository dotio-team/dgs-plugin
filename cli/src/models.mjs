// 역할별 모델 설정 파일(<claude 설정 폴더>/rules/dgs-models.md). install 이 만든 것만 uninstall 이 지운다.
import fs from 'node:fs';
import path from 'node:path';

export const MODELS_MARKER = '# Written by dgs install. dgs uninstall removes this file only while this line stays first.';

export const DEFAULT_MODELS = `${MODELS_MARKER}
# DGS model configuration. One line per role. Delete a line to fall back to the skill default.
# \`inherit-parent\` or \`auto\` as a value: the role runs on the parent chat model.
feature, refactoring: opus xhigh
bug-fix: opus xhigh
perf-issue: opus xhigh
hillclimb: opus xhigh
judgment and prose: opus xhigh
arena runners: inherit-parent
arena cross-judge pool: inherit-parent
swarm workers: opus high
interrogate reviewers: inherit-parent
`;

export const modelsFile = (claudeDir) => path.join(claudeDir, 'rules', 'dgs-models.md');

/** 없으면 기본값을 쓴다. { status: 'created' | 'kept', file } */
export function ensureModels(claudeDir) {
  const file = modelsFile(claudeDir);
  if (fs.existsSync(file)) return { status: 'kept', file };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, DEFAULT_MODELS, { flag: 'wx' });
  return { status: 'created', file };
}

/** 첫 줄이 표식일 때만 지운다. { status: 'removed' | 'absent' | 'kept', file } */
export function removeModels(claudeDir) {
  const file = modelsFile(claudeDir);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { status: 'absent', file }; }
  if (text.split(/\r?\n/, 1)[0] !== MODELS_MARKER) return { status: 'kept', file };
  fs.rmSync(file);
  return { status: 'removed', file };
}
