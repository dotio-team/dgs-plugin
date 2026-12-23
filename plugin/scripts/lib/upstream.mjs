import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { matchGlob } from './glob.mjs';

const compiled = new WeakMap();

export function loadMap(file, upstreamDir = path.join(path.dirname(file), 'upstream')) {
  const map = JSON.parse(fs.readFileSync(file, 'utf8'));
  map.upstreamSkills = listSkillDirs(upstreamDir);
  const overlayDir = path.join(path.dirname(file), 'overlay');
  try {
    map.routerExclude = JSON.parse(fs.readFileSync(path.join(overlayDir, 'router-exclude.json'), 'utf8'));
  } catch {
    map.routerExclude = null;
  }
  map.prepend = {};
  try {
    for (const f of fs.readdirSync(overlayDir).sort()) {
      const m = /^(.+)\.prepend\.md$/.exec(f);
      if (m) map.prepend[`skills/${m[1]}/SKILL.md`] = fs.readFileSync(path.join(overlayDir, f), 'utf8').replace(/\s+$/, '');
    }
  } catch {}
  return map;
}

export function kebab(title) {
  return title.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-');
}

export function excludedPlaybooks(map) {
  const r = map.routerExclude;
  if (!r || !Array.isArray(r.playbooks)) return [];
  return r.playbooks.map((p) => ({ ...p, path: `${r.router}/playbooks/${kebab(p.title)}.md` }));
}

export function listSkillDirs(upstreamDir) {
  try {
    return fs
      .readdirSync(path.join(upstreamDir, 'skills'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

export function lineHash(line) {
  return crypto.createHash('sha256').update(line).digest('hex');
}

function toPattern(spec) {
  const m = /^\/(.+)\/([a-z]*)$/s.exec(spec);
  if (m) return new RegExp(m[1], m[2].includes('g') ? m[2] : m[2] + 'g');
  return spec;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function upstreamSkills(map) {
  return map.upstreamSkills || [];
}

function compile(map) {
  if (compiled.has(map)) return compiled.get(map);
  const skills = upstreamSkills(map);
  const excluded = new Set(skills.filter((s) => isExcluded(`skills/${s}/SKILL.md`, map)));
  const skillName = (s) => (map.skills && map.skills[s]) || `${map.skillPrefix}${s}`;
  const names = {};
  for (const s of skills) names[s] = skillName(s);
  const agents = map.agents || {};
  const byLength = (a, b) => b.length - a.length || (a < b ? -1 : 1);
  const all = [...Object.keys(names)].sort(byLength);
  const hyphenated = [...all.filter((n) => n.includes('-')), ...Object.keys(agents)].sort(byLength);
  const principles = {};
  for (const s of skills) if (s.startsWith('principle-')) principles[s.slice('principle-'.length)] = names[s];
  const alt = (list) => list.map(escapeRe).join('|');
  const c = {
    names,
    agents,
    pluginPrefix: map.pluginPrefix || '',
    excluded,
    lineRules: (map.lineRules || []).map((r) => ({ re: new RegExp(r.match), replace: r.replace })),
    replace: (map.replace || []).map(([from, to]) => [toPattern(from), to]),
    brand: (map.brand || []).map(([from, to]) => [toPattern(from), to]),
    slashRe: all.length ? new RegExp(`(?<![\\w./:-])/(${alt(all)})(?![\\w-])`, 'g') : null,
    pathRe: all.length ? new RegExp(`(?<=(?:\\.\\./|skills/))(${alt(all)})(?=/)`, 'g') : null,
    boldRe: new RegExp(`\\*\\*(${alt([...all, ...Object.keys(principles)].sort(byLength))})\\*\\*`, 'g'),
    tickRe: all.length ? new RegExp(`\`(${alt(all)})\``, 'g') : null,
    wordRe: hyphenated.length ? new RegExp(`(?<![\\w-])(${alt(hyphenated)})(?![\\w-])`, 'g') : null,
    principles,
    banned: (map.banned || []).map((b) => {
      const m = /^\/(.+)\/([a-z]*)$/.exec(b);
      if (m) return { re: new RegExp(m[1], m[2].replace('g', '')), word: m[1].replace(/\\b|\(\?<?[=!][^)]*\)/g, '') };
      return { re: new RegExp(escapeRe(b), 'i'), word: b };
    }),
    allow: new Set(map.allow || []),
  };
  compiled.set(map, c);
  return c;
}

function applyPairs(line, pairs) {
  let out = line;
  for (const [from, to] of pairs) {
    out = typeof from === 'string' ? out.split(from).join(to) : out.replace(from, to);
  }
  return out;
}

function renameSkills(line, c) {
  let out = line;
  const full = (n) => c.names[n] || c.agents[n] || n;
  if (c.slashRe) out = out.replace(c.slashRe, (_, n) => `/${c.pluginPrefix}${full(n)}`);
  if (c.pathRe) out = out.replace(c.pathRe, (n) => full(n));
  out = out.replace(c.boldRe, (_, n) => `**${c.names[n] || c.principles[n]}**`);
  if (c.tickRe) out = out.replace(c.tickRe, (_, n) => `\`${full(n)}\``);
  if (c.wordRe) out = out.replace(c.wordRe, (n) => full(n));
  return out;
}

export function transformLine(line, map) {
  const c = compile(map);
  let out = line;
  for (const r of c.lineRules) {
    if (r.re.test(out)) {
      if (r.replace === null) return null;
      out = r.replace;
      break;
    }
  }
  out = applyPairs(out, c.replace);
  out = renameSkills(out, c);
  out = applyPairs(out, c.brand);
  return filterRouterList(out, map);
}

export function filterRouterList(line, map) {
  const titles = excludedPlaybooks(map).map((p) => p.title);
  if (!titles.length) return line;
  const m = /^(.*?)(\.?)$/.exec(line);
  const items = m[1].split(', ');
  if (items.length < 5) return line;
  const drop = new Set(titles);
  const hits = items.filter((i) => drop.has(i)).length;
  if (hits < 3) return line;
  return items.filter((i) => !drop.has(i)).join(', ') + m[2];
}

function splitFrontmatter(lines) {
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  return end > 0 ? end : null;
}

function transformFrontmatter(lines, end, map, relPath) {
  const c = compile(map);
  const isAgent = relPath.startsWith('agents/');
  const isSkill = /^skills\/[^/]+\/SKILL\.md$/.test(relPath);
  const out = [];
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv && isAgent && (map.agentDropKeys || []).includes(kv[1])) continue;
    if (kv && kv[1] === 'name' && isSkill) {
      const dir = relPath.split('/')[1];
      out.push(`name: ${c.names[dir] || (map.skills && map.skills[dir]) || map.skillPrefix + dir}`);
      continue;
    }
    if (kv && kv[1] === 'name' && isAgent) {
      out.push(`name: ${c.agents[kv[2].trim()] || kv[2].trim()}`);
      continue;
    }
    if (kv && kv[1] === 'model' && isAgent && map.agentModel) {
      out.push(`model: ${map.agentModel}`);
      continue;
    }
    out.push(transformLine(line, map));
  }
  return ['---', ...out.filter((l) => l !== null), '---'];
}

export function transformLines(lines, map, relPath) {
  const end = splitFrontmatter(lines);
  const head = end ? transformFrontmatter(lines, end, map, relPath) : [];
  const body = (end ? lines.slice(end + 1) : lines).map((l) => transformLine(l, map)).filter((l) => l !== null);
  const target = targetPath(relPath, map);
  const prepend = target && map.prepend && map.prepend[target];
  if (prepend) return [...head, '', ...prepend.split('\n'), ...body];
  return [...head, ...body];
}

export function transformText(text, map, relPath) {
  return transformLines(text.split('\n'), map, relPath).join('\n');
}

export function isExcluded(relPath, map) {
  if (excludedPlaybooks(map).some((p) => p.path === relPath)) return true;
  return (map.exclude || []).some((e) => matchGlob(relPath, e.glob));
}

export function targetPath(relPath, map) {
  const p = relPath.replace(/\\/g, '/');
  if (!(map.generate || []).some((g) => matchGlob(p, g))) return null;
  if (isExcluded(p, map)) return null;
  const parts = p.split('/');
  if (parts[0] === 'skills' && parts.length >= 3) {
    const name = (map.skills && map.skills[parts[1]]) || `${map.skillPrefix}${parts[1]}`;
    return ['skills', name, ...parts.slice(2)].join('/');
  }
  if (parts[0] === 'agents' && parts.length === 2) {
    const base = parts[1].replace(/\.md$/, '');
    return `agents/${(map.agents && map.agents[base]) || map.skillPrefix + base}.md`;
  }
  return null;
}

export function findBanned(text, map) {
  const c = compile(map);
  const hits = [];
  text.split('\n').forEach((line, i) => {
    const hash = lineHash(line);
    if (c.allow.has(hash)) return;
    for (const b of c.banned) {
      if (b.re.test(line)) hits.push({ line: i + 1, word: b.word, hash });
    }
  });
  return hits;
}

const LINK_RE = /\]\(([^)\s]+)\)/g;
const TICK_RE = /`((?:\.\.?\/|playbooks\/|references\/)[^`\s<>*]*\.md)`/g;

export function linksIn(text) {
  const out = [];
  for (const [re, kind] of [[LINK_RE, 'link'], [TICK_RE, 'tick']]) {
    for (const m of text.matchAll(re)) {
      const link = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('#') || link.startsWith('/') || link.includes('<')) continue;
      out.push({ link, kind });
    }
  }
  return out;
}

export function walk(dir, base = dir) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...walk(full, base));
    else if (e.isFile()) files.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return files;
}

export function checkLinks(outDir, files) {
  const list = files || walk(outDir).filter((f) => f.endsWith('.md'));
  const broken = [];
  for (const rel of list) {
    if (!rel.endsWith('.md')) continue;
    let text;
    try {
      text = fs.readFileSync(path.join(outDir, rel), 'utf8');
    } catch {
      continue;
    }
    const parts = rel.split('/');
    const skillRoot = parts[0] === 'skills' && parts.length > 2 ? path.join(outDir, parts[0], parts[1]) : null;
    for (const { link, kind } of linksIn(text)) {
      const clean = decodeURI(link.split('#')[0]);
      const bases = [path.dirname(path.join(outDir, rel))];
      if (kind === 'tick' && skillRoot) bases.push(skillRoot);
      if (!bases.some((b) => fs.existsSync(path.resolve(b, clean)))) broken.push({ file: rel, link });
    }
  }
  return broken;
}

export function applyPatches(lines, patches) {
  const p = patches || {};
  const seen = new Set();
  const rejected = new Set();
  const out = [];
  for (const line of lines) {
    const h = lineHash(line);
    if (!Object.prototype.hasOwnProperty.call(p, h)) {
      out.push(line);
      continue;
    }
    seen.add(h);
    const next = p[h];
    if (next === null) continue;
    if (typeof next !== 'string' || next.length > Math.max(2 * line.length, 1)) {
      rejected.add(h);
      out.push(line);
      continue;
    }
    out.push(...next.split('\n'));
  }
  const stale = Object.keys(p).filter((h) => !seen.has(h)).sort();
  return { lines: out, stale, rejected: [...rejected].sort() };
}

export function excludedSkillNames(map) {
  const c = compile(map);
  return [...c.excluded].map((s) => c.names[s]).sort();
}

export function lineProblems(line, targetRel, outputs, map, existsOnDisk = () => false) {
  const problems = [];
  for (const hit of findBanned(line, map)) problems.push(`금지어 ${hit.word}`);
  const parts = targetRel.split('/');
  const skillRoot = parts[0] === 'skills' && parts.length > 2 ? `${parts[0]}/${parts[1]}` : null;
  for (const { link, kind } of linksIn(line)) {
    const clean = decodeURI(link.split('#')[0]);
    const bases = [path.posix.dirname(targetRel)];
    if (kind === 'tick' && skillRoot) bases.push(skillRoot);
    const ok = bases.some((b) => {
      const r = path.posix.normalize(path.posix.join(b, clean));
      return outputs.has(r) || existsOnDisk(r);
    });
    if (!ok) problems.push(`깨진 링크 ${link}`);
  }
  for (const p of excludedPlaybooks(map)) {
    const t = escapeRe(p.title);
    const file = escapeRe(p.path.split('/').pop());
    if (new RegExp(`\\*\\*${t}\\*\\*|\\b${t} playbook|(?<![\\w-])${file}`).test(line)) problems.push(`제외된 플레이북 ${p.title}`);
  }
  for (const name of excludedSkillNames(map)) {
    if (new RegExp(`(?<![\\w-])${escapeRe(name)}(?![\\w-])`).test(line)) problems.push(`제외된 스킬 ${name}`);
  }
  return problems;
}
