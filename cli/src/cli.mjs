import fs from 'node:fs';
import readline from 'node:readline';
import { makeContext } from './context.mjs';
import { printBanner } from './brand.mjs';
import { runInstall, printChecks } from './install.mjs';
import { runStatus } from './status.mjs';
import { runUninstall } from './uninstall.mjs';
import { runWatch } from './watch.mjs';
import { checkAll, requiredFailed } from './prereqs.mjs';
import { tag, dim } from './ui.mjs';

export const HELP = `DGS (Dotio Guardrail System)

사용법
  dgs install [--plugin-source <폴더|git 주소>] [--yes] [--setup-models] [--scope user --workspace <폴더> --customer <id> --org <조직>]
      이 저장소에 DGS 를 설치합니다. 고객 저장소 폴더 안에서 실행하세요.
      --scope user 면 이 컴퓨터 전체에 설치합니다. DGS 설정이 있는 저장소와 작업 공간 안에서만 켜지고, 다른 폴더에서는 조용합니다.
  dgs status      브랜치, 플러그인 상태, 마지막 검증, 거절 사유, 열린 PR 을 보여 줍니다.
  dgs doctor      설치에 필요한 프로그램이 갖춰졌는지 점검합니다.
  dgs uninstall   이 저장소에서 DGS 설정을 되돌립니다. .dgs/ 폴더는 그대로 둡니다.
  dgs watch [--pr <번호>] [--demo]
      PR 이 판정, 병합, dev 배포, 배포 검증을 거치는 모습을 보여 줍니다.
      번호가 없으면 지금 브랜치의 PR 을 봅니다. --demo 는 인터넷 없이 시연합니다.
  dgs --version   버전을 보여 줍니다.
  dgs help        이 도움말을 보여 줍니다.

옵션
  --plugin-source <값>  플러그인이 있는 폴더 또는 git 주소 (환경변수 DGS_PLUGIN_SOURCE 도 가능, 없으면 도티오 배포 저장소)
  --scope <project|local|user>  설정을 저장소 공용(.claude/settings.json), 이 저장소의 내 컴퓨터 전용(.claude/settings.local.json),
                        또는 이 컴퓨터 전체(~/.claude/settings.json)에 둡니다. user 는 저장소 밖에서도 설치됩니다
  --workspace <폴더>    고객사 저장소를 모아 두는 폴더(예: ~/acme). 그 안의 설정 없는 새 작업에도 기본 규칙이 붙습니다
  --customer <id>       --workspace 와 함께: 고객사 id(예: acme)
  --org <GitHub 조직>   --workspace 와 함께: 새 저장소를 만들 GitHub 조직(예: Acme-dev)
  --sandbox-profile <이름>  --workspace 와 함께: 새 작업이 쓸 AWS 프로필(기본 sandbox)
  --yes, -y             확인 질문 없이 진행합니다
  --no-animation        배너 애니메이션을 끕니다
  --setup-models        설치 뒤 claude 로 역할별 모델 설정 대화(/dgs:dgs-setup)를 실행합니다
  --claude-dir <폴더>   Claude Code 설정 폴더 (기본 ~/.claude, 시험용)
  --config <파일>       watch 가 읽을 dgs.config.json (기본: 저장소에서 찾음)
  --interval <초>       watch 가 GitHub 를 다시 확인하는 간격 (기본 10)
  --timeout <초>        watch 가 기다리는 최대 시간 (기본 3600)

설치가 끝나면 claude 를 열고 하고 싶은 일을 말로 적기만 하면 됩니다.
`;

export function parseArgs(argv) {
  const o = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const val = (name) => {
      if (a.includes('=')) return a.slice(a.indexOf('=') + 1);
      i += 1;
      return argv[i];
    };
    if (a === '--version' || a === '-v') o.flags.version = true;
    else if (a === '--help' || a === '-h') o.flags.help = true;
    else if (a === '--yes' || a === '-y') o.flags.yes = true;
    else if (a === '--no-animation') o.flags.noAnimation = true;
    else if (a === '--setup-models') o.flags.setupModels = true;
    else if (a === '--plugin-source' || a.startsWith('--plugin-source=')) o.flags.pluginSource = val();
    else if (a === '--claude-dir' || a.startsWith('--claude-dir=')) o.flags.claudeDir = val();
    else if (a === '--scope' || a.startsWith('--scope=')) o.flags.scope = val();
    else if (a === '--workspace' || a.startsWith('--workspace=')) o.flags.workspace = val();
    else if (a === '--customer' || a.startsWith('--customer=')) o.flags.customer = val();
    else if (a === '--org' || a.startsWith('--org=')) o.flags.org = val();
    else if (a === '--sandbox-profile' || a.startsWith('--sandbox-profile=')) o.flags.sandboxProfile = val();
    else if (a === '--pr' || a.startsWith('--pr=')) o.flags.pr = val();
    else if (a === '--config' || a.startsWith('--config=')) o.flags.config = val();
    else if (a === '--interval' || a.startsWith('--interval=')) o.flags.interval = val();
    else if (a === '--timeout' || a.startsWith('--timeout=')) o.flags.timeout = val();
    else if (a === '--demo') o.flags.demo = true;
    else if (a.startsWith('-')) o.flags.unknown = a;
    else o._.push(a);
  }
  return o;
}

function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch { return '0.0.0'; }
}

function ask(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (ans) => { rl.close(); resolve(!/^\s*n/i.test(ans)); });
  });
}

/** main(argv, overrides) → 종료 코드. overrides 로 ctx 를 갈아 끼울 수 있다(테스트). */
export async function main(argv, overrides = {}) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const version = readVersion();
  const base = {
    version,
    ...(args.flags.claudeDir ? { claudeDir: args.flags.claudeDir } : {}),
    ...overrides,
  };
  const ctx = makeContext(base);
  const err = (l) => process.stderr.write(`${l}\n`);

  if (args.flags.version) { ctx.out(version); return 0; }
  if (args.flags.unknown) { err(`알 수 없는 옵션입니다: ${args.flags.unknown}`); err('도움말: dgs help'); return 2; }
  if (!cmd || cmd === 'help' || args.flags.help) { ctx.out(HELP); return 0; }
  if (args.flags.scope && !['project', 'local', 'user'].includes(args.flags.scope)) {
    err('--scope 는 project, local, user 중 하나여야 합니다.');
    return 2;
  }
  if (args.flags.workspace && !/^[a-z0-9-]+$/.test(args.flags.customer || '')) {
    err('--workspace 에는 --customer <고객사 id>(영문 소문자, 숫자, 하이픈)가 필요합니다.');
    return 2;
  }

  switch (cmd) {
    case 'install': {
      if (!overrides.banner) {
        ctx.banner = () => printBanner(process.stdout, { animate: !args.flags.noAnimation && process.stdout.isTTY === true });
      }
      if (!overrides.confirm && process.stdin.isTTY && process.stdout.isTTY) ctx.confirm = ask;
      const workspace = args.flags.workspace ? { dir: args.flags.workspace, customer: args.flags.customer, org: args.flags.org, sandboxProfile: args.flags.sandboxProfile } : null;
      const r = await runInstall(ctx, { pluginSource: args.flags.pluginSource, yes: args.flags.yes, scope: args.flags.scope, setupModels: args.flags.setupModels, workspace });
      return r.code;
    }
    case 'status': return runStatus(ctx);
    case 'doctor': {
      ctx.out(tag('설치 환경 점검 중'));
      const results = checkAll({ exec: ctx.exec, nodeVersion: ctx.nodeVersion, cwd: ctx.cwd });
      printChecks(ctx, results);
      const bad = requiredFailed(results);
      ctx.out('');
      if (bad.length) { ctx.out(`꼭 필요한 것 ${bad.length}개가 빠져 있습니다. 위 안내대로 설치한 뒤 다시 확인해 주세요.`); return 1; }
      ctx.out(dim('꼭 필요한 것은 모두 갖춰졌습니다.'));
      return 0;
    }
    case 'uninstall': return runUninstall(ctx, { pluginSource: args.flags.pluginSource });
    case 'watch': {
      const pr = args.flags.pr === undefined ? undefined : Number(args.flags.pr);
      if (pr !== undefined && !(Number.isInteger(pr) && pr > 0)) { err('--pr 은 PR 번호여야 합니다.'); return 2; }
      return runWatch(ctx, { pr, demo: args.flags.demo, config: args.flags.config, interval: args.flags.interval, timeout: args.flags.timeout });
    }
    default:
      err(`알 수 없는 명령입니다: ${cmd}`);
      err('도움말: dgs help');
      return 2;
  }
}
