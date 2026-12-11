// Claude Code 설정 JSON(.claude/settings.json 등)에 DGS 항목만 합치고 뺀다.
// 다른 키는 건드리지 않는다. JSON 이 깨져 있으면 아무것도 쓰지 않고 멈춘다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const STATUSLINE_MARKER = '# dotio-dgs';

export class SettingsError extends Error {
  constructor(message, file) {
    super(message);
    this.name = 'SettingsError';
    this.file = file;
  }
}

export function readSettings(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { exists: false, data: {}, indent: 2 };
    throw new SettingsError(`설정 파일을 읽지 못했습니다: ${file} (${e.code || e.message})`, file);
  }
  if (raw.trim() === '') return { exists: true, data: {}, indent: 2 };
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw new SettingsError(
      `설정 파일의 JSON 형식이 깨져 있어 아무것도 바꾸지 않았습니다: ${file}\n  파일을 열어 쉼표나 따옴표를 고친 뒤 다시 실행해 주세요. (${e.message})`,
      file,
    );
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new SettingsError(`설정 파일의 최상위가 객체({})가 아니어서 아무것도 바꾸지 않았습니다: ${file}`, file);
  }
  // 파일의 들여쓰기를 그대로 쓰려고 첫 들여쓴 줄을 본다
  const m = /^([ \t]+)"/m.exec(raw);
  return { exists: true, data, indent: m ? m[1] : 2 };
}

export function isDgsStatusLine(sl) {
  return Boolean(sl && typeof sl === 'object' && typeof sl.command === 'string' && sl.command.includes(STATUSLINE_MARKER));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isMap = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));

/**
 * 순수 함수. data 를 바꾸지 않고 { next, changes, notes } 를 돌려준다.
 * opts: { marketplaceName, marketplaceSource, pluginId, statusLineCommand }
 */
export function planInstall(data, opts) {
  const next = structuredClone(data);
  const changes = [];
  const notes = [];

  if (opts.marketplaceName && opts.marketplaceSource) {
    const m = isMap(next.extraKnownMarketplaces) ? next.extraKnownMarketplaces : {};
    // autoUpdate: 제3자 마켓플레이스는 자동 업데이트가 기본으로 꺼져 있어, 도티오가 고친 규칙이 고객 PC 에 저절로 가지 않는다.
    const want = { source: opts.marketplaceSource, autoUpdate: true };
    if (!same(m[opts.marketplaceName], want)) {
      m[opts.marketplaceName] = want;
      next.extraKnownMarketplaces = m;
      changes.push('extraKnownMarketplaces');
    }
  }

  const ep = isMap(next.enabledPlugins) ? next.enabledPlugins : {};
  if (ep[opts.pluginId] !== true) {
    ep[opts.pluginId] = true;
    next.enabledPlugins = ep;
    changes.push('enabledPlugins');
  }

  if (opts.statusLineCommand) {
    const want = { type: 'command', command: opts.statusLineCommand, refreshInterval: 1 };
    const cur = next.statusLine;
    if (cur === undefined) {
      next.statusLine = want;
      changes.push('statusLine');
    } else if (isDgsStatusLine(cur)) {
      if (cur.command !== want.command || cur.type !== 'command' || cur.refreshInterval !== want.refreshInterval) {
        next.statusLine = { ...cur, ...want };
        changes.push('statusLine');
      }
    } else {
      notes.push('statusLine-kept');
    }
  }
  return { next, changes, notes };
}

/** 순수 함수. DGS 가 넣은 항목만 뺀다. original(설치 전 내용)에 있던 빈 객체는 남긴다. */
export function planUninstall(data, { marketplaceName, pluginId, original }) {
  const keep = (key) => Boolean(original && isMap(original[key]));
  const next = structuredClone(data);
  const changes = [];
  const ids = [].concat(pluginId || []);
  const mps = [].concat(marketplaceName || []);
  for (const id of ids) {
    if (next.enabledPlugins && Object.hasOwn(next.enabledPlugins, id)) {
      delete next.enabledPlugins[id];
      if (!changes.includes('enabledPlugins')) changes.push('enabledPlugins');
    }
  }
  if (next.enabledPlugins && Object.keys(next.enabledPlugins).length === 0 && !keep('enabledPlugins')) delete next.enabledPlugins;
  for (const mp of mps) {
    if (next.extraKnownMarketplaces && Object.hasOwn(next.extraKnownMarketplaces, mp)) {
      delete next.extraKnownMarketplaces[mp];
      if (!changes.includes('extraKnownMarketplaces')) changes.push('extraKnownMarketplaces');
    }
  }
  if (next.extraKnownMarketplaces && Object.keys(next.extraKnownMarketplaces).length === 0 && !keep('extraKnownMarketplaces')) delete next.extraKnownMarketplaces;
  if (isDgsStatusLine(next.statusLine)) {
    delete next.statusLine;
    changes.push('statusLine');
  }
  return { next, changes };
}

/** 임시 파일에 쓰고 이름을 바꿔서, 중간에 끊겨도 반쯤 쓴 설정 파일이 남지 않게 한다. 링크면 대상 파일을 고친다. */
function write(file, data, indent = 2) {
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.dgs-${process.pid}.tmp`;
  const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o777 : undefined;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, indent)}\n`, mode === undefined ? undefined : { mode });
  fs.renameSync(tmp, target);
}

/** 설치 전 설정 보관 위치. 저장소 밖($DGS_HOME/backups)이라 실수로 커밋되지 않는다. */
export function backupFileFor(dgsHome, file) {
  const id = crypto.createHash('sha1').update(path.resolve(file)).digest('hex').slice(0, 12);
  return path.join(dgsHome, 'backups', `${id}-${path.basename(file)}`);
}

/**
 * claude 와 DGS 가 설정을 바꾸기 전에 부른다. DGS 항목이 없는 파일이면 보관본을 새로 쓰고 그 경로를 돌려준다.
 * 파일이 없으면 지난 보관본을 지운다(uninstall 이 "DGS 가 만든 파일"로 알아보게).
 */
export function saveBackup(file, backupFile, opts) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    fs.rmSync(backupFile, { force: true });
    return null;
  }
  const { data } = readSettings(file);
  if (planUninstall(data, opts).changes.length) return null; // 이미 DGS 가 들어 있어 설치 전 내용이 아니다
  fs.mkdirSync(path.dirname(backupFile), { recursive: true });
  fs.writeFileSync(backupFile, raw);
  return backupFile;
}

/** 파일에 반영한다. 바뀐 게 없으면 파일을 건드리지 않는다. */
export function applyInstall(file, opts) {
  const { exists, data, indent } = readSettings(file); // 깨졌으면 여기서 던진다
  const { next, changes, notes } = planInstall(data, opts);
  if (changes.length === 0) return { status: 'unchanged', changes, notes };
  write(file, next, indent);
  return { status: exists ? 'updated' : 'created', changes, notes };
}

/** opts.backupFile 이 있으면 설치 전 내용으로 보고, 다 쓴 보관본은 지운다. 보관본이 없으면 DGS 가 만든 파일로 본다. */
export function applyUninstall(file, opts) {
  const { exists, data, indent } = readSettings(file);
  const saved = opts.backupFile && fs.existsSync(opts.backupFile) ? readSettings(opts.backupFile) : null;
  const original = saved && saved.data;
  if (opts.backupFile) fs.rmSync(opts.backupFile, { force: true });
  if (!exists) return { status: 'unchanged', changes: [] };
  const { next, changes } = planUninstall(data, { ...opts, original });
  if (changes.length === 0) return { status: 'unchanged', changes };
  if (Object.keys(next).length === 0 && !original) {
    fs.rmSync(file); // DGS 가 만든 파일이라 비게 되면 지운다
    return { status: 'removed', changes };
  }
  write(file, next, saved ? saved.indent : indent); // claude 가 설치 중에 2칸으로 다시 쓰므로 원래 들여쓰기로 되돌린다
  return { status: 'updated', changes };
}
