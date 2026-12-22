#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PLUGIN_ROOT,
  readStdinJson,
  findConfigRoot,
  findWorkspace,
  loadConfig,
  currentBranch,
  pendingRework,
  scriptCommand,
} from '../scripts/lib/repo.mjs';

function unquote(v) {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\"/g, '"');
  }
  return s;
}

export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const out = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    const [, key, rest] = kv;
    if (/^[>|][+-]?\s*$/.test(rest)) {
      const block = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) {
        block.push(lines[++i].trim());
      }
      out[key] = block.join(' ').replace(/\s+/g, ' ').trim();
    } else {
      out[key] = unquote(rest);
    }
  }
  return out;
}

export function readSkills(skillsDir) {
  let names = [];
  try {
    names = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
  const skills = [];
  for (const dirName of names) {
    let text;
    try {
      text = fs.readFileSync(path.join(skillsDir, dirName, 'SKILL.md'), 'utf8');
    } catch {
      continue;
    }
    const fm = parseFrontmatter(text);
    if (String(fm['disable-model-invocation']).trim() === 'true') continue;
    const name = fm.name || dirName;
    let description = fm.description || '';
    if (description.length > 140) description = description.slice(0, 139) + '…';
    skills.push({ name, description });
  }
  return skills;
}

export function buildContext({ config, skills, pending, branch }) {
  const base = typeof config.baseBranch === 'string' && config.baseBranch ? config.baseBranch : null;
  const protectedPaths = Array.isArray(config.protectedPaths) ? config.protectedPaths : [];
  const maxLines = config.scope && config.scope.maxChangedLines;
  const lines = [];
  lines.push('[DGS] 이 저장소는 도티오 가드레일 시스템(DGS)이 지킵니다. 아래 규칙을 따르세요.');
  lines.push('');
  lines.push('기본 규칙');
  const rules = [];
  rules.push('사용자는 개발자가 아닙니다. 쉬운 한국어로 말하고, 명령어 실행을 사용자에게 시키지 말고 직접 실행합니다.');
  rules.push('진행 방식, 테스트, 검증, PR, 병합, 배포는 사용자에게 묻지 않고 직접 정해서 합니다.');
  rules.push('사용자에게는 무엇을 원하는지만 묻습니다. 한 번에 하나씩, 부드러운 말투로, 추천안을 함께 주어 "네"만 해도 되게 묻습니다.');
  rules.push('설계 문서, 계획, 비교표는 보여 주지 않습니다. 고를 일이 생기면 시안 3~5개를 화면이나 이미지로 만들어 하나를 추천하고, 보고 고르게 합니다.');
  rules.push('작업 강도는 변경에 맞춥니다. 문구·색·간격·오타·한 부품의 모양처럼 작고 위험이 낮은 변경(파일 몇 개, 수십 줄, 새 파일·의존성·빌드 설정·백엔드 없음)은 계획과 시안 없이 바로 고치고 검증 한 번, AS-IS/TO-BE 한 장으로 끝냅니다. DGS 판정도 이런 변경은 바뀐 패키지 테스트·타입·린트만 빠르게 돕니다. 결제·로그인·주문·개인정보·DB·백엔드·여러 화면에 걸친 기능은 전체 과정(계획, 새 화면 시안 3~5개, 전체 테스트)으로 합니다. 애매하면 틀렸을 때 고객에게 무엇이 깨지는지 보고, 돈·데이터·접근이면 전체 과정입니다.');
  rules.push('화면이나 문서(견적서 PDF, 메일 등)가 바뀌면 PR 전에 dgs-ship의 화면 비교 단계대로 바뀌기 전(AS-IS)과 뒤(TO-BE)를 찍고, 사진을 직접 열어 확인한 뒤 보고서를 열어 보여 줍니다. 바뀐 내용은 글보다 그 보고서로 설명합니다.');
  const where = branch ? ` 지금 브랜치: ${branch}` : '';
  rules.push(base
    ? `작업은 ${base}에서 새 브랜치를 만들어 합니다. ${base}, main, releases/*, hotfix/*에 직접 커밋하거나 push하지 않습니다.${where}`
    : `작업은 새 브랜치를 만들어 합니다. dgs.config.json에 기준 브랜치(baseBranch)가 없어 커밋하지 않은 변경만 검사합니다. main, releases/*, hotfix/*에 직접 커밋하거나 push하지 않습니다.${where}`);
  if (base) {
    rules.push(`새 요청을 시작할 때마다 git fetch 로 최신을 받아 origin/${base}에서 새 브랜치를 만듭니다. 앞 작업의 브랜치에 새 요청을 이어서 쌓지 않습니다(같은 작업을 마저 하거나 판정에서 돌아온 사유를 고칠 때만 그 브랜치를 씁니다).`);
    rules.push('이 폴더에 다른 작업의 커밋하지 않은 변경이 있으면 건드리지 말고 EnterWorktree 도구로 작업 폴더(worktree)를 따로 만들어 거기서 합니다. git worktree add 만 하고 이 폴더에 머물면 끝내기 전 검증이 새 폴더의 변경을 보지 못합니다.');
  }
  rules.push(protectedPaths.length
    ? `보호 경로(${protectedPaths.join(', ')})는 고치지 않습니다. 꼭 필요하면 사용자에게 "도티오에 요청하세요"라고 알립니다.`
    : '배포 설정, 워크플로, dgs.config.json은 고치지 않습니다. 꼭 필요하면 사용자에게 "도티오에 요청하세요"라고 알립니다.');
  rules.push('요청은 적힌 만큼만 해석합니다. 요청에 없던 동작이 사용자에게 보이게 달라져야 하면 쉬운 말로 먼저 묻습니다. 코드가 하는 일을 이름만 보고 짐작하지 않고 실제 구현을 읽어 확인합니다.');
  rules.push('DB 표나 칸 추가, 공개 API 응답 모양, 권한 경계, 데이터 이전처럼 되돌리기 비싼 결정은 가장 쉬운 방법으로 바로 가지 않고 대안을 둘 이상 비교해 직접 정합니다. 고려한 대안, 선택한 이유, 되돌리기 비용은 PR 본문에 적습니다.');
  rules.push('테스트를 지우거나 약하게 바꿔서 통과시키지 않습니다. 실패는 원인에서 고칩니다.');
  rules.push(`판정을 통과한 변경은 개발 서버까지 자동으로 나갑니다. 운영은 사람이 개발 서버에서 확인한 뒤 승인해야 나갑니다. 사용자가 "운영에 내보내줘"라고 하면 Read 도구로 ${path.join(PLUGIN_ROOT, 'skills', 'dgs-release', 'SKILL.md')} 를 열고 따릅니다.`);
  rules.push(`끝내기 전에 검증을 돌립니다: ${scriptCommand('verify.mjs')} . 실패하면 고치고 다시 돌린 뒤 보고서를 만듭니다: ${scriptCommand('report.mjs')}`);
  if (maxLines) rules.push(`변경은 작게 유지합니다(바뀐 줄 ${maxLines}줄 이하). 요청에 없는 정리나 개선은 하지 않습니다.`);
  rules.push(`PR이 판정에서 거절되면 ${scriptCommand('rework.mjs')} 로 사유를 받아 고칩니다.`);
  rules.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  if (skills.length) {
    lines.push('');
    lines.push('DGS 스킬 (Skill 도구로 부릅니다. 플러그인 접두사가 붙어 dgs:<이름> 형태입니다)');
    for (const s of skills) lines.push(`- ${s.name}: ${s.description}`);
  }
  if (pending) {
    const reasons = Array.isArray(pending.verdict.reasons) ? pending.verdict.reasons : [];
    lines.push('');
    lines.push(`[DGS] 밀린 거절 사유가 있습니다(${pending.round}회차, ${reasons.length}건). 다른 일보다 재작업을 먼저 하세요: dgs-rework 스킬을 따르고, 사유는 ${'.dgs/rework/' + path.basename(pending.file)} 에 있습니다. 사용자에게도 "지난번 판정에서 돌아온 사유를 먼저 고치겠습니다"라고 알립니다.`);
  }
  return lines.join('\n');
}

// 작업 공간 안이지만 dgs.config.json 이 아직 없는 새 폴더·새 저장소에 넣는 기본 규칙. 판정과 검증은 아직 없으므로 사람과 에이전트의 약속만 남긴다.
export function buildWorkspaceContext(ws) {
  const org = ws.org ? `GitHub 의 ${ws.org} 조직` : 'GitHub 고객사 조직';
  const profile = ws.sandboxProfile || 'sandbox';
  const rules = [
    '사용자는 개발자가 아닙니다. 쉬운 한국어로 말하고, 명령어는 직접 실행합니다. 진행 방식, 테스트, 배포는 묻지 않고 정합니다.',
    '사용자에게는 무엇을 원하는지만 묻습니다. 한 번에 하나씩, 부드러운 말투로, 추천안을 함께 줍니다. 설계 문서 대신 시안 3~5개를 화면이나 이미지로 보여 주고 고르게 합니다.',
    `운영 서비스, 운영 DB, 운영 AWS 자원은 건드리지 않습니다. AWS 는 --profile ${profile} 만 쓰고, 자원 이름은 sbx- 로 시작하고, 설정값은 /sandbox/ 아래에 둡니다.`,
    '비밀값(키, 토큰, 비밀번호)은 화면에 출력하지 않고 커밋하지 않습니다.',
    `새 서비스를 시작하려면 Read 도구로 ${path.join(PLUGIN_ROOT, 'skills', 'dgs-new-service', 'SKILL.md')} 를 열고 그대로 따릅니다. 표준 틀로 ${org}에 저장소를 만들고, 도티오에 DGS 등록을 요청하는 순서입니다. 등록되면 판정과 검증이 켜집니다.`,
  ];
  return [
    `[DGS] 이 폴더는 ${ws.customer} 작업 공간 안이지만 아직 DGS 설정(dgs.config.json)이 없는 새 작업입니다. 아래 기본 규칙을 따르세요.`,
    '',
    ...rules.map((r, i) => `${i + 1}. ${r}`),
  ].join('\n');
}

export function main() {
  const input = readStdinJson();
  const dir = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const root = findConfigRoot(dir);
  const config = root ? loadConfig(root) : null;
  if (!config) {
    const ws = findWorkspace(dir);
    if (ws) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: buildWorkspaceContext(ws) } }));
    return 0;
  }
  const branch = currentBranch(root);
  const skills = readSkills(path.join(PLUGIN_ROOT, 'skills'));
  let pending = null;
  try {
    pending = pendingRework(root, branch);
  } catch {
    pending = null;
  }
  const additionalContext = buildContext({ config, skills, pending, branch });
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch {
    process.exitCode = 0;
  }
}
