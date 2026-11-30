// --plugin-source 값(로컬 폴더 또는 git 주소)을 Claude Code 마켓플레이스 정보로 바꾼다.
// Claude Code 는 플러그인 폴더만으로는 설치할 수 없고 "마켓플레이스"가 필요하다.
// 근거: https://code.claude.com/docs/en/plugins/marketplace-reference.md
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { STATUSLINE_MARKER } from './settings.mjs';

export const MARKETPLACE_NAME = 'dotio-dgs';
export const DEFAULT_PLUGIN_NAME = 'dgs';
// 고객이 받는 배포 저장소. DGS 저장소 main 의 plugin/, cli/ 가 자동으로 복사된다(.github/workflows/sync-plugin-repo.yml).
export const DEFAULT_PLUGIN_SOURCE = 'https://github.com/dotio-team/dgs-plugin.git';

export class SourceError extends Error {}

const readJson = (f) => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
};

export function looksLikeGit(arg) {
  return /^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/.test(arg);
}

function splitRef(arg) {
  const i = arg.lastIndexOf('#');
  return i > 0 ? { base: arg.slice(0, i), ref: arg.slice(i + 1) } : { base: arg, ref: undefined };
}

/**
 * 상태 표시줄 스크립트 위치를 모를 때(원격 설치) claude 의 설치 기록(installed_plugins.json)에서 찾는 셸 명령.
 * 캐시 폴더에는 지난 버전이 남고 폴더 이름 순서가 버전 순서가 아니어서 기록을 따른다.
 * 지금 폴더가 속한 저장소의 기록을 먼저 쓰고, 없으면 마지막 기록을 쓴다.
 */
export function cacheStatusLineScript(marketplace, plugin) {
  const js = 'const fs=require("fs"),os=require("os"),path=require("path");'
    + 'const d=process.env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),".claude");let e=[];'
    + `try{e=JSON.parse(fs.readFileSync(path.join(d,"plugins","installed_plugins.json"),"utf8")).plugins[${JSON.stringify(`${plugin}@${marketplace}`)}]||[]}catch{}`
    + 'const c=process.cwd()+path.sep;'
    + 'const m=e.filter((x)=>x.projectPath&&c.startsWith(x.projectPath+path.sep)).sort((a,b)=>b.projectPath.length-a.projectPath.length);'
    + 'const p=(m[0]||e[e.length-1]||{}).installPath;if(p)process.stdout.write(path.join(p,"scripts","statusline.mjs"))';
  return `"$(node -e '${js}' 2>/dev/null)"`;
}

/**
 * 읽기만 한다(디스크를 바꾸지 않는다). 돌려주는 값:
 * { kind, marketplaceName, pluginName, pluginId, marketplaceSource, addArg,
 *   statusLineScript (절대경로 또는 null), scopeDefault, copy?: {from,to,marketplaceRoot} }
 */
export function inspectSource(arg, { cwd = process.cwd(), dgsHome } = {}) {
  if (!arg) throw new SourceError('플러그인 위치가 필요합니다. --plugin-source <폴더 또는 git 주소> 로 알려 주세요.');

  const abs = path.resolve(cwd, arg);
  if (!looksLikeGit(arg) && fs.existsSync(abs)) {
    const st = fs.statSync(abs);
    if (!st.isDirectory()) throw new SourceError(`폴더가 아닙니다: ${abs}`);

    const mpFile = path.join(abs, '.claude-plugin', 'marketplace.json');
    const mp = readJson(mpFile);
    if (mp) {
      const entries = Array.isArray(mp.plugins) ? mp.plugins : [];
      const entry = entries.find((p) => p && p.name === DEFAULT_PLUGIN_NAME) || entries[0];
      if (!mp.name || !entry) throw new SourceError(`마켓플레이스 파일에 name 또는 plugins 가 없습니다: ${mpFile}`);
      const script = typeof entry.source === 'string'
        ? path.join(abs, entry.source, 'scripts', 'statusline.mjs')
        : null;
      return {
        kind: 'local-marketplace', marketplaceName: mp.name, pluginName: entry.name,
        pluginId: `${entry.name}@${mp.name}`,
        marketplaceSource: { source: 'directory', path: abs }, addArg: abs,
        statusLineScript: script, scopeDefault: 'local',
      };
    }

    const manifest = readJson(path.join(abs, '.claude-plugin', 'plugin.json'));
    if (manifest && manifest.name) {
      const home = dgsHome || path.join(process.env.HOME || '', '.dgs');
      const root = path.join(home, 'marketplaces', MARKETPLACE_NAME);
      return {
        kind: 'local-plugin', marketplaceName: MARKETPLACE_NAME, pluginName: manifest.name,
        pluginId: `${manifest.name}@${MARKETPLACE_NAME}`,
        marketplaceSource: { source: 'directory', path: root }, addArg: root,
        statusLineScript: path.join(root, manifest.name, 'scripts', 'statusline.mjs'),
        scopeDefault: 'local',
        copy: { from: abs, to: path.join(root, manifest.name), marketplaceRoot: root, description: manifest.description || 'Dotio Guardrail System' },
      };
    }
    throw new SourceError(
      `이 폴더에서 플러그인을 찾지 못했습니다: ${abs}\n  .claude-plugin/plugin.json 또는 .claude-plugin/marketplace.json 이 있는 폴더를 알려 주세요.`,
    );
  }

  if (looksLikeGit(arg)) {
    const { base, ref } = splitRef(arg);
    return gitSpec({ source: 'git', url: base, ...(ref ? { ref } : {}) }, arg);
  }
  if (/^[\w.-]+\/[\w.-]+(#.+)?$/.test(arg)) {
    const { base, ref } = splitRef(arg);
    return gitSpec({ source: 'github', repo: base, ...(ref ? { ref } : {}) }, arg);
  }
  throw new SourceError(`플러그인 위치를 찾지 못했습니다: ${arg}\n  폴더 경로가 맞는지, 또는 https:// 로 시작하는 git 주소인지 확인해 주세요.`);
}

function gitSpec(marketplaceSource, addArg) {
  return {
    kind: 'git', marketplaceName: MARKETPLACE_NAME, pluginName: DEFAULT_PLUGIN_NAME,
    pluginId: `${DEFAULT_PLUGIN_NAME}@${MARKETPLACE_NAME}`,
    marketplaceSource, addArg, statusLineScript: null, scopeDefault: 'project',
  };
}

export function statusLineCommand(spec) {
  const target = spec.statusLineScript ? JSON.stringify(spec.statusLineScript) : cacheStatusLineScript(spec.marketplaceName, spec.pluginName);
  return `node ${target} ${STATUSLINE_MARKER}`;
}

function treeSignature(dir) {
  const h = crypto.createHash('sha1');
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      if (name === '.git' || name === 'node_modules' || name === '.DS_Store') continue;
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      if (st.isDirectory()) { h.update(`d:${path.relative(dir, p)}\n`); walk(p); }
      else if (st.isFile()) { h.update(`f:${path.relative(dir, p)}\n`); h.update(fs.readFileSync(p)); }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return h.digest('hex');
}

/** 로컬 플러그인 폴더를 전용 마켓플레이스 폴더로 복사하고 marketplace.json 을 만든다. 바뀐 게 없으면 false. */
export function materialize(spec) {
  if (!spec.copy) return false;
  const { from, to, marketplaceRoot, description } = spec.copy;
  let changed = false;
  if (treeSignature(from) !== treeSignature(to)) {
    fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, {
      recursive: true,
      filter: (src) => !['.git', 'node_modules', '.DS_Store'].includes(path.basename(src)),
    });
    changed = true;
  }
  const mpFile = path.join(marketplaceRoot, '.claude-plugin', 'marketplace.json');
  const want = {
    name: spec.marketplaceName,
    owner: { name: 'Dotio' },
    description: 'Dotio Guardrail System',
    plugins: [{ name: spec.pluginName, source: `./${spec.pluginName}`, description }],
  };
  const cur = readJson(mpFile);
  if (JSON.stringify(cur) !== JSON.stringify(want)) {
    fs.mkdirSync(path.dirname(mpFile), { recursive: true });
    fs.writeFileSync(mpFile, `${JSON.stringify(want, null, 2)}\n`);
    changed = true;
  }
  return changed;
}
