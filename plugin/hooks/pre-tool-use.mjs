#!/usr/bin/env node
// Bash 명령을 실행하기 전에, DGS 판정을 건너뛰거나 저장소 보호 설정을 바꾸는 명령을 막는다.
// 서버 쪽 규칙(GitHub 저장소 규칙)이 진짜 잠금이고, 이 훅은 에이전트가 우회를 시도하기 전에 멈추게 하는 앞단이다.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { readStdinJson } from '../scripts/lib/repo.mjs';

const PROTECTED_REF = /^(?:refs\/heads\/)?(?:develop|main|master|releases\/.+|hotfix\/.+)$/;
const PUSH_OPTIONS_WITH_VALUE = new Set(['--repo', '--receive-pack', '--exec', '-o', '--push-option']);

const RULES = [
  { re: /\bgh\s+pr\s+merge\b/, why: 'PR 병합은 DGS 판정이 통과하면 자동으로 합니다.' },
  { re: /\bgh\s+(?:secret|variable)\s+(?:set|delete|remove)\b/, why: '저장소 비밀값과 변수는 도티오가 관리합니다.' },
  { re: /\bgh\s+repo\s+(?:edit|delete|rename|archive)\b/, why: '저장소 설정은 도티오가 관리합니다.' },
  { re: /\bgh\s+workflow\s+(?:run|enable|disable)\b/, why: '배포와 워크플로 실행은 도티오가 관리합니다.' },
  { re: /\bgh\s+ruleset\b(?!\s+(?:list|view|check))/, why: '저장소 규칙은 도티오가 관리합니다.' },
  {
    re: /(?:\bgh\s+api\b|api\.github\.com).*(?:\/rulesets|\/protection|\/environments|\/actions\/secrets|\/actions\/variables|\/collaborators|\/hooks|\/keys|\/actions\/permissions|\/merge\b|\/merges\b|\/git\/refs)/,
    write: true,
    why: '저장소 규칙, 보호 설정, 비밀값, 협업자, 브랜치는 API 로도 바꾸지 않습니다. 도티오가 관리합니다.',
  },
];
const WRITE_METHOD = /(?:-X|--method)\s*['"]?(?:POST|PUT|PATCH|DELETE)\b|\s-(?:f|F)\s|--field\b|--raw-field\b|--input\b|-d\s|--data\b/i;

function currentBranch(cwd) {
  const r = spawnSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

function pushTargets(segment) {
  const words = segment.trim().split(/\s+/).slice(2);
  const positional = [];
  for (let i = 0; i < words.length; i += 1) {
    if (PUSH_OPTIONS_WITH_VALUE.has(words[i])) i += 1;
    else if (!words[i].startsWith('-')) positional.push(words[i].replace(/^['"]|['"]$/g, ''));
  }
  return positional.slice(1).map((spec) => spec.replace(/^\+/, '').split(':').at(-1));
}

export function blockedCommand(command, { cwd } = {}) {
  const text = String(command ?? '');
  for (const rule of RULES) {
    if (rule.re.test(text) && (!rule.write || WRITE_METHOD.test(text))) return rule.why;
  }
  for (const segment of text.split(/&&|\|\||;|\|/)) {
    if (!/^\s*git\s+push\b/.test(segment)) continue;
    const targets = pushTargets(segment);
    if (targets.length === 0) {
      if (/\s--(?:all|mirror)\b/.test(segment) || PROTECTED_REF.test(currentBranch(cwd))) {
        return '지금 브랜치가 develop 이나 운영 브랜치입니다. 새 브랜치를 만들어 푸시하고 PR 을 올리세요.';
      }
    } else if (targets.some((t) => PROTECTED_REF.test(t))) {
      return 'develop 과 운영 브랜치(main, releases, hotfix)에는 직접 푸시하지 않습니다. 새 브랜치로 푸시하고 develop 으로 PR 을 올리면 DGS 가 판정해 합칩니다.';
    }
  }
  return null;
}

function main() {
  const input = readStdinJson();
  if (input?.tool_name !== 'Bash') return;
  const why = blockedCommand(input.tool_input?.command, { cwd: input.cwd });
  if (!why) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `[DGS] 이 명령은 실행하지 않습니다. ${why} 꼭 필요하면 사용자에게 도티오에 요청하라고 알리세요.`,
      },
    }),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
