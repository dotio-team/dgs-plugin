// Claude Code 설정 JSON(.claude/settings.json 등)에 DGS 항목만 합치고 뺀다.
// 다른 키는 건드리지 않는다. JSON 이 깨져 있으면 아무것도 쓰지 않고 멈춘다.
import fs from 'node:fs';
import path from 'node:path';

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
    if (e.code === 'ENOENT') return { exists: false, data: {} };
    throw new SettingsError(`설정 파일을 읽지 못했습니다: ${file} (${e.code || e.message})`, file);
  }
  if (raw.trim() === '') return { exists: true, data: {} };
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
  return { exists: true, data };
}

export function isDgsStatusLine(sl) {
  return Boolean(sl && typeof sl === 'object' && typeof sl.command === 'string' && sl.command.includes(STATUSLINE_MARKER));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 순수 함수. data 를 바꾸지 않고 { next, changes, notes } 를 돌려준다.
 * opts: { marketplaceName, marketplaceSource, pluginId, statusLineCommand }
 */
export function planInstall(data, opts) {
  const next = structuredClone(data);
  const changes = [];
  const notes = [];

  if (opts.marketplaceName && opts.marketplaceSource) {
    const m = next.extraKnownMarketplaces && typeof next.extraKnownMarketplaces === 'object' ? next.extraKnownMarketplaces : {};
    const want = { source: opts.marketplaceSource };
    if (!same(m[opts.marketplaceName], want)) {
      m[opts.marketplaceName] = want;
      next.extraKnownMarketplaces = m;
      changes.push('extraKnownMarketplaces');
    }
  }

  const ep = next.enabledPlugins && typeof next.enabledPlugins === 'object' ? next.enabledPlugins : {};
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

/** 순수 함수. DGS 가 넣은 항목만 뺀다. */
export function planUninstall(data, { marketplaceName, pluginId }) {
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
  if (next.enabledPlugins && Object.keys(next.enabledPlugins).length === 0) delete next.enabledPlugins;
  for (const mp of mps) {
    if (next.extraKnownMarketplaces && Object.hasOwn(next.extraKnownMarketplaces, mp)) {
      delete next.extraKnownMarketplaces[mp];
      if (!changes.includes('extraKnownMarketplaces')) changes.push('extraKnownMarketplaces');
    }
  }
  if (next.extraKnownMarketplaces && Object.keys(next.extraKnownMarketplaces).length === 0) delete next.extraKnownMarketplaces;
  if (isDgsStatusLine(next.statusLine)) {
    delete next.statusLine;
    changes.push('statusLine');
  }
  return { next, changes };
}

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

/** 파일에 반영한다. 바뀐 게 없으면 파일을 건드리지 않는다. */
export function applyInstall(file, opts) {
  const { exists, data } = readSettings(file); // 깨졌으면 여기서 던진다
  const { next, changes, notes } = planInstall(data, opts);
  if (changes.length === 0) return { status: 'unchanged', changes, notes, backup: null };
  let backup = null;
  if (exists) {
    const bak = `${file}.bak`;
    if (!fs.existsSync(bak)) {
      fs.copyFileSync(file, bak);
      backup = bak;
    }
  }
  write(file, next);
  return { status: exists ? 'updated' : 'created', changes, notes, backup };
}

export function applyUninstall(file, opts) {
  const { exists, data } = readSettings(file);
  if (!exists) return { status: 'unchanged', changes: [] };
  const { next, changes } = planUninstall(data, opts);
  if (changes.length === 0) return { status: 'unchanged', changes };
  const bak = `${file}.bak`;
  if (Object.keys(next).length === 0 && !fs.existsSync(bak)) {
    fs.rmSync(file); // DGS 가 만든 파일이라 비게 되면 지운다
    return { status: 'removed', changes };
  }
  write(file, next);
  return { status: 'updated', changes };
}
