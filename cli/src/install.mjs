import fs from 'node:fs';
import path from 'node:path';
import { checkAll, requiredFailed } from './prereqs.mjs';
import { DEFAULT_PLUGIN_SOURCE, inspectSource, materialize, statusLineCommand, SourceError } from './plugin-source.mjs';
import { applyInstall, saveBackup, backupFileFor, SettingsError } from './settings.mjs';
import { ensureGitignore } from './gitignore.mjs';
import { ensureModels } from './models.mjs';
import { okLine, failLine, noteLine, hintLine, tag, dim } from './ui.mjs';

export function projectRoot(ctx) {
  const r = ctx.exec('git', ['rev-parse', '--show-toplevel'], { cwd: ctx.cwd });
  return !r.error && r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

export function printChecks(ctx, results) {
  for (const r of results) {
    if (r.ok) ctx.out(okLine(r.label, r.detail));
    else if (r.required) { ctx.out(failLine(r.label, r.detail)); if (r.hint) ctx.out(hintLine(r.hint)); }
    else { ctx.out(noteLine(r.label, r.detail)); if (r.hint) ctx.out(hintLine(r.hint)); }
  }
}

const readJsonLoose = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const sortedJson = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

/** 설치 기록(plugins[id] = [{ scope, projectPath? }])에 이 범위의 설치가 있는지. project·local 은 같은 저장소 경로여야 한다.
 *  범위를 주지 않으면 어느 범위든 하나라도 있으면 있다고 본다(uninstall 이 쓰는 방식). */
export function pluginInstalled(installed, pluginId, scope, root) {
  const entries = installed?.plugins?.[pluginId] ?? installed?.[pluginId];
  if (!Array.isArray(entries)) return Boolean(entries) && !scope;
  if (!scope) return entries.length > 0;
  return entries.some((e) => e && e.scope === scope && (scope === 'user' || !e.projectPath || !root || path.resolve(e.projectPath) === path.resolve(root)));
}

/** claude 가 이미 알고 있는 마켓플레이스/설치 기록인지. 마켓플레이스는 같은 출처로 등록된 경우만 안다고 본다.
 *  플러그인은 범위까지 맞아야 안다고 본다. 저장소(project) 설치가 있다고 컴퓨터 전체(user) 설치를 건너뛰던 문제를 막는다. */
export function claudeKnows(claudeDir, { marketplaceName, marketplaceSource, pluginId }, { scope, root } = {}) {
  const km = readJsonLoose(path.join(claudeDir, 'plugins', 'known_marketplaces.json'));
  const ip = readJsonLoose(path.join(claudeDir, 'plugins', 'installed_plugins.json'));
  const entry = km && km[marketplaceName];
  return {
    marketplace: Boolean(entry && (!marketplaceSource || sortedJson(entry.source) === sortedJson(marketplaceSource))),
    plugin: pluginInstalled(ip, pluginId, scope, root),
  };
}

export function settingsFileFor(root, scope, claudeDir) {
  if (scope === 'user') return path.join(claudeDir, 'settings.json');
  return path.join(root, '.claude', scope === 'local' ? 'settings.local.json' : 'settings.json');
}

export const WORKSPACE_FILE = '.dgs-workspace.json';

/** 작업 공간 표시 파일을 쓴다. 같은 내용이면 건드리지 않는다. 바뀌었으면 true. */
export function ensureWorkspace(dir, { customer, org, sandboxProfile }) {
  const file = path.join(dir, WORKSPACE_FILE);
  const want = { schema: 1, customer, ...(org ? { org } : {}), ...(sandboxProfile ? { sandboxProfile } : {}) };
  const text = `${JSON.stringify(want, null, 2)}\n`;
  try {
    if (fs.readFileSync(file, 'utf8') === text) return { file, changed: false };
  } catch {}
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
  return { file, changed: true };
}

export async function runInstall(ctx, opts = {}) {
  await ctx.banner();
  ctx.out(`Dotio Guardrail System v${ctx.version}`);
  ctx.out('');
  let changed = false;

  // (2) 사전 점검
  ctx.out(tag('사전 점검 중'));
  const results = checkAll({ exec: ctx.exec, nodeVersion: ctx.nodeVersion, cwd: ctx.cwd });
  printChecks(ctx, results);
  const userScope = opts.scope === 'user';
  const root = projectRoot(ctx) || (userScope ? null : undefined);
  if (root === undefined) {
    ctx.out('');
    ctx.out(failLine('설치를 이어갈 수 없습니다', '고객 저장소 폴더 안에서 다시 실행해 주세요'));
    return { code: 1, changed: false };
  }
  if (!results.find((r) => r.id === 'node').ok) {
    ctx.out('');
    ctx.out(failLine('설치를 이어갈 수 없습니다', `Node.js 18 이상이 필요합니다. 지금은 v${String(ctx.nodeVersion).replace(/^v/, '')} 입니다`));
    ctx.out(hintLine('설치: brew install node  그다음 터미널을 새로 열고 같은 명령을 다시 실행해 주세요'));
    return { code: 1, changed: false };
  }
  const claudeOk = results.find((r) => r.id === 'claude').ok;
  const missingRequired = requiredFailed(results).filter((r) => r.id !== 'git' && r.id !== 'node');
  if (missingRequired.length) {
    ctx.out(dim('  위 빠진 것은 나중에 채워도 됩니다. 가능한 부분까지 먼저 설치합니다.'));
  }
  ctx.out('');

  // (3) 플러그인 위치 확인
  let spec;
  try {
    spec = inspectSource(opts.pluginSource || ctx.env.DGS_PLUGIN_SOURCE || DEFAULT_PLUGIN_SOURCE, { cwd: ctx.cwd, dgsHome: ctx.dgsHome });
  } catch (e) {
    if (!(e instanceof SourceError)) throw e;
    ctx.out(failLine('DGS 플러그인 위치', ''));
    ctx.out(hintLine(e.message));
    return { code: 1, changed: false };
  }

  if (ctx.confirm && !opts.yes) {
    const yes = await ctx.confirm(`${userScope ? '이 컴퓨터 전체' : root} 에 DGS 를 설치할까요? [Y/n] `);
    if (!yes) { ctx.out('설치하지 않고 멈췄습니다.'); return { code: 0, changed: false }; }
  }

  ctx.out(tag('설치 중'));
  const scope = opts.scope || spec.scopeDefault;
  const settingsFile = settingsFileFor(root, scope, ctx.claudeDir);
  const relSettings = root && !userScope ? path.relative(root, settingsFile) : settingsFile;
  const execCwd = root || ctx.cwd;

  try {
    // 로컬 폴더는 전용 마켓플레이스 폴더에 복사한다
    const copied = materialize(spec);
    if (copied) changed = true;

    // claude 가 설정 파일을 고치기 전에 원래 내용을 저장소 밖에 보관한다
    const backup = saveBackup(settingsFile, backupFileFor(ctx.dgsHome, settingsFile), spec);

    // claude CLI 로 실제 설치 (marketplace add, install). 실패하면 설정 파일을 건드리지 않고 멈춘다.
    const env = { CLAUDE_CONFIG_DIR: ctx.claudeDir };
    const manual = `직접 실행: claude plugin marketplace add ${spec.addArg}  그다음  claude plugin install ${spec.pluginId} --scope ${scope}`;
    let cliChanged = false;
    if (claudeOk) {
      const known = claudeKnows(ctx.claudeDir, spec, { scope, root });
      const steps = [];
      if (!known.marketplace) steps.push(['마켓플레이스 등록', ['plugin', 'marketplace', 'add', spec.addArg]]);
      if (!known.plugin) steps.push(['플러그인 설치', ['plugin', 'install', spec.pluginId, '--scope', scope]]);
      for (const [label, args] of steps) {
        const r = ctx.exec('claude', args, { cwd: execCwd, env, timeout: 120000 });
        if (r.error || r.status !== 0) {
          ctx.out(failLine('Claude Code 플러그인', `${label} 실패`));
          ctx.out(hintLine((r.stderr || r.stdout || String(r.error || '')).trim().split('\n')[0]));
          ctx.out(hintLine(manual));
          ctx.out('');
          ctx.out(failLine('설치를 마치지 못했습니다', '위 문제를 해결한 뒤 다시 실행해 주세요'));
          return { code: 1, changed };
        }
        cliChanged = true;
      }
    }
    if (cliChanged) changed = true;

    // (3)+(4) 설정 파일: 마켓플레이스, 플러그인 켜기, 상태 표시줄
    const res = applyInstall(settingsFile, {
      marketplaceName: spec.marketplaceName,
      marketplaceSource: spec.marketplaceSource,
      pluginId: spec.pluginId,
      statusLineCommand: statusLineCommand(spec),
    });
    const pluginChanged = res.changes.includes('enabledPlugins') || res.changes.includes('extraKnownMarketplaces');
    const slChanged = res.changes.includes('statusLine');
    if (res.status !== 'unchanged') changed = true;

    if (!claudeOk) {
      ctx.out(noteLine('Claude Code 플러그인', ''));
      ctx.out(hintLine('claude 가 없어 설정만 해 두었습니다. claude 를 설치한 뒤 다시 실행해 주세요'));
      ctx.out(hintLine(manual));
    } else if (pluginChanged || cliChanged || copied) {
      ctx.out(okLine('Claude Code 플러그인 설치', `${spec.pluginId} · ${relSettings}`));
    } else {
      ctx.out(okLine('Claude Code 플러그인 설치', '이미 되어 있음'));
    }
    if (backup) ctx.out(hintLine(`원래 설정은 ${backup} 에 보관했습니다.`));

    if (res.notes.includes('statusLine-kept')) {
      ctx.out(noteLine('상태 표시줄', '이미 다른 상태 표시줄이 있어 그대로 두었습니다'));
    } else {
      ctx.out(okLine('상태 표시줄 연결', slChanged ? relSettings : '이미 되어 있음'));
    }

    // (5) .gitignore (저장소 안에서 설치할 때만)
    if (root) {
      const ignoreEntries = ['.dgs/'];
      if (scope === 'local') ignoreEntries.push('.claude/settings.local.json');
      let ignoreChanged = false;
      for (const e of ignoreEntries) if (ensureGitignore(root, e)) ignoreChanged = true;
      if (ignoreChanged) changed = true;
      ctx.out(okLine('.gitignore 에 .dgs/ 등록', ignoreChanged ? '추가했습니다' : '이미 되어 있음'));
    }

    // (5-1) 작업 공간 표시
    if (opts.workspace) {
      const dir = path.resolve(ctx.cwd, opts.workspace.dir.replace(/^~(?=$|\/)/, ctx.env.HOME || ''));
      const ws = ensureWorkspace(dir, opts.workspace);
      if (ws.changed) changed = true;
      ctx.out(okLine('작업 공간 표시', `${ws.file}${ws.changed ? '' : ' · 이미 되어 있음'}`));
    }
  } catch (e) {
    if (e instanceof SettingsError) {
      ctx.out(failLine('설정 파일', ''));
      ctx.out(hintLine(e.message));
      return { code: 1, changed };
    }
    throw e;
  }

  // (6) dgs.config.json
  if (!root) {
    ctx.out(okLine('dgs.config.json', '이 컴퓨터 전체 설치라 저장소마다 따로 확인합니다'));
  } else if (fs.existsSync(path.join(root, 'dgs.config.json'))) {
    ctx.out(okLine('dgs.config.json', '확인했습니다'));
  } else {
    ctx.out(noteLine('dgs.config.json', '아직 없습니다'));
    ctx.out(hintLine('이 파일은 도티오가 고객사에 맞춰 만들어 전달합니다. 직접 만들지 않아도 됩니다.'));
  }

  // (7) 역할별 모델 설정
  const models = ensureModels(ctx.claudeDir);
  if (models.status === 'created') changed = true;
  ctx.out(okLine('역할별 모델 설정', models.status === 'created' ? `기본값으로 만들었습니다 · ${models.file}` : '이미 있어서 그대로 두었습니다'));
  if (opts.setupModels) {
    if (!claudeOk) {
      ctx.out(noteLine('모델 설정 대화', 'claude 가 없어 실행하지 못했습니다'));
      ctx.out(hintLine('claude 를 설치한 뒤 직접 실행: claude -p "/dgs:dgs-setup"'));
    } else {
      ctx.out(tag('모델 설정 대화를 시작합니다'));
      const r = ctx.exec('claude', ['-p', '/dgs:dgs-setup'], { cwd: execCwd, env: { CLAUDE_CONFIG_DIR: ctx.claudeDir }, timeout: 600000 });
      const said = String(r.stdout || '').trim();
      if (said) ctx.out(said);
      if (r.error || r.status !== 0) {
        ctx.out(noteLine('모델 설정 대화', `끝까지 진행하지 못했습니다: ${(r.stderr || String(r.error || '')).trim().split('\n')[0]}`));
        ctx.out(hintLine('직접 실행: claude -p "/dgs:dgs-setup"'));
      }
    }
  }

  // (8) 마무리
  ctx.out('');
  if (!changed) ctx.out('이미 모두 설치되어 있어서 바꾼 것이 없습니다.');
  ctx.out(`${tag('준비됐습니다.')} 이제 claude 를 열고 하고 싶은 일을 말로 적어 주세요.`);
  ctx.out(dim('  지금 상태는 dgs status 로 볼 수 있습니다.'));
  return { code: 0, changed };
}
