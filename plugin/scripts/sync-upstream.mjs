#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  loadMap,
  transformLines,
  targetPath,
  findBanned,
  checkLinks,
  walk,
  applyPatches,
  transformLine,
  lineProblems,
  lineHash,
} from './lib/upstream.mjs';
import { spawn } from 'node:child_process';
import { matchGlob } from './lib/glob.mjs';

export const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(PLUGIN, 'vendor');
const UPSTREAM = path.join(VENDOR, 'upstream');
const MANIFEST = path.join(VENDOR, 'generated.json');
const UPSTREAM_JSON = path.join(VENDOR, 'UPSTREAM.json');
const PATCHES = path.join(VENDOR, 'patches');
const IMPORT = ['skills', 'agents', 'docs', 'LICENSE', 'README.md', 'plugin.json'];
const SOURCE_URL = 'https://github.com/cursor/plugins/tree/main/pstack';
const HEADER = '생성됨: plugin/scripts/sync-upstream.mjs 가 vendor/upstream 에서 만든 파일입니다. 직접 수정 금지';

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

function withHeader(text, rel) {
  if (rel.endsWith('.md')) {
    const lines = text.split('\n');
    if (lines[0] === '---') {
      const end = lines.indexOf('---', 1);
      if (end > 0) {
        lines.splice(end + 1, 0, '', `<!-- ${HEADER} -->`);
        return lines.join('\n');
      }
    }
    return `<!-- ${HEADER} -->\n\n${text}`;
  }
  const comment = /\.(ts|mjs|js)$/.test(rel) ? `// ${HEADER}` : /\.sh$/.test(rel) || text.startsWith('#!/bin/sh') || text.startsWith('#!/usr/bin/env bash') ? `# ${HEADER}` : null;
  if (!comment) return text;
  if (text.startsWith('#!')) {
    const nl = text.indexOf('\n');
    return `${text.slice(0, nl + 1)}${comment}\n${text.slice(nl + 1)}`;
  }
  return `${comment}\n${text}`;
}

export function patchFile(rel, patchesDir = PATCHES) {
  return path.join(patchesDir, `${rel}.json`);
}

export function loadPatches(rel, patchesDir = PATCHES) {
  try {
    return JSON.parse(fs.readFileSync(patchFile(rel, patchesDir), 'utf8'));
  } catch {
    return {};
  }
}

export function buildOutputs({ upstreamDir = UPSTREAM, map, hooks = {}, patchesDir = PATCHES } = {}) {
  const outputs = new Map();
  outputs.patchIssues = [];
  for (const rel of walk(upstreamDir)) {
    const target = targetPath(rel, map);
    if (!target) continue;
    const src = path.join(upstreamDir, rel);
    const buf = fs.readFileSync(src);
    const mode = fs.statSync(src).mode & 0o777;
    if (isBinary(buf)) {
      outputs.set(target, { content: buf, mode, source: rel });
      continue;
    }
    let lines = buf.toString('utf8').split('\n');
    if (rel.endsWith('.md')) {
      const r = applyPatches(lines, loadPatches(rel, patchesDir));
      for (const h of r.stale) outputs.patchIssues.push({ source: rel, hash: h, why: '맞지 않는 패치' });
      for (const h of r.rejected) outputs.patchIssues.push({ source: rel, hash: h, why: '원본보다 2배 넘게 긴 패치' });
      lines = r.lines;
    }
    if (hooks.beforeTransform) lines = hooks.beforeTransform(lines, rel, target);
    if (rel.endsWith('.md')) lines = transformLines(lines, map, rel);
    if (hooks.afterTransform) lines = hooks.afterTransform(lines, rel, target);
    if (lines === null) continue;
    outputs.set(target, { content: withHeader(lines.join('\n'), target), mode, source: rel });
  }
  return outputs;
}

export function needsWork({ upstreamDir = UPSTREAM, map, outputs, pluginDir = PLUGIN, patchesDir = PATCHES }) {
  const keys = new Set(outputs.keys());
  const onDisk = (rel) => fs.existsSync(path.join(pluginDir, rel));
  const items = [];
  for (const [target, { source }] of outputs) {
    if (!source.endsWith('.md')) continue;
    const patches = loadPatches(source, patchesDir);
    const lines = fs.readFileSync(path.join(upstreamDir, source), 'utf8').split('\n');
    const seen = new Set();
    for (const line of lines) {
      const hash = lineHash(line);
      if (seen.has(hash)) continue;
      seen.add(hash);
      const patched = Object.prototype.hasOwnProperty.call(patches, hash) ? patches[hash] : line;
      if (patched === null) continue;
      const problems = [];
      for (const part of String(patched).split('\n')) {
        const t = transformLine(part, map);
        if (t !== null) problems.push(...lineProblems(t, target, keys, map, onDisk));
      }
      if (problems.length) items.push({ source, target, hash, line, transformed: transformLine(line, map), problems });
    }
  }
  return items;
}
function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).files || [];
  } catch {
    return [];
  }
}

function removeEmptyDirs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) removeEmptyDirs(path.join(dir, e.name));
  }
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

export function writeOutputs(outputs, pluginDir = PLUGIN) {
  for (const rel of readManifest()) {
    if (!outputs.has(rel)) fs.rmSync(path.join(pluginDir, rel), { force: true });
  }
  for (const [rel, { content, mode }] of outputs) {
    const file = path.join(pluginDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const next = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    let same = false;
    try {
      same = fs.readFileSync(file).equals(next);
    } catch {}
    if (!same) fs.writeFileSync(file, next);
    if ((fs.statSync(file).mode & 0o777) !== mode) fs.chmodSync(file, mode);
  }
  for (const top of ['skills', 'agents']) removeEmptyDirs(path.join(pluginDir, top));
  const files = [...outputs.keys()].sort();
  fs.writeFileSync(MANIFEST, JSON.stringify({ note: HEADER, files }, null, 2) + '\n');
}

function hashTree(dir) {
  const files = {};
  for (const rel of walk(dir)) files[rel] = sha(fs.readFileSync(path.join(dir, rel)));
  return files;
}

export function importUpstream(from, map) {
  const prev = (() => {
    try {
      return JSON.parse(fs.readFileSync(UPSTREAM_JSON, 'utf8'));
    } catch {
      return { files: {} };
    }
  })();
  fs.rmSync(UPSTREAM, { recursive: true, force: true });
  fs.mkdirSync(UPSTREAM, { recursive: true });
  const skip = (map && map.importSkip) || [];
  for (const name of IMPORT) {
    const src = path.join(from, name);
    if (!fs.existsSync(src)) continue;
    fs.cpSync(src, path.join(UPSTREAM, name), {
      recursive: true,
      filter: (file) => {
        const rel = path.relative(from, file).split(path.sep).join('/');
        return !skip.some((s) => matchGlob(rel, s.glob));
      },
    });
  }
  const files = hashTree(UPSTREAM);
  let version = null;
  try {
    version = JSON.parse(fs.readFileSync(path.join(UPSTREAM, 'plugin.json'), 'utf8')).version || null;
  } catch {}
  const changed = Object.keys(files).filter((f) => prev.files[f] && prev.files[f] !== files[f]);
  const added = Object.keys(files).filter((f) => !prev.files[f]);
  const removed = Object.keys(prev.files).filter((f) => !files[f]);
  fs.writeFileSync(UPSTREAM_JSON, JSON.stringify({ name: 'upstream', version, source: SOURCE_URL, files }, null, 2) + '\n');
  return { version, changed, added, removed };
}

export function scanTargets(pluginDir = PLUGIN) {
  const files = [];
  for (const top of ['skills', 'agents']) {
    for (const rel of walk(path.join(pluginDir, top))) files.push(`${top}/${rel}`);
  }
  return files;
}

export function runCheck(map, { pluginDir = PLUGIN, outputs } = {}) {
  const banned = [];
  for (const rel of scanTargets(pluginDir)) {
    const buf = fs.readFileSync(path.join(pluginDir, rel));
    if (isBinary(buf)) continue;
    for (const hit of findBanned(buf.toString('utf8'), map)) banned.push({ file: rel, ...hit });
  }
  const links = checkLinks(pluginDir, scanTargets(pluginDir).filter((f) => f.endsWith('.md')));
  const stale = [];
  if (outputs) {
    for (const [rel, { content }] of outputs) {
      let cur = null;
      try {
        cur = fs.readFileSync(path.join(pluginDir, rel));
      } catch {}
      const next = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
      if (!cur || !cur.equals(next)) stale.push(rel);
    }
  }
  const patchIssues = outputs ? outputs.patchIssues || [] : [];
  return { banned, links, stale, patchIssues };
}

export function formatCheck({ banned, links, stale, patchIssues = [] }) {
  const lines = [];
  for (const p of patchIssues) lines.push(`${p.why} ${p.source} ${p.hash}`);
  for (const b of banned) lines.push(`금지어 ${b.file}:${b.line} ${b.word} ${b.hash}`);
  for (const l of links) lines.push(`깨진 링크 ${l.file} -> ${l.link}`);
  for (const s of stale) lines.push(`생성물이 최신이 아님 ${s}`);
  lines.push(`금지어 ${banned.length}건, 깨진 링크 ${links.length}건, 최신 아님 ${stale.length}건, 패치 문제 ${patchIssues.length}건`);
  return lines.join('\n');
}

export const DRAFT_PROMPT = `You rewrite single lines of English skill files for DGS (Dotio Guardrail System), a Claude Code plugin named "dgs". These skills were adapted from another plugin. The output must not name that plugin, its author, its editor, or other vendors.

Facts about the target:
- The harness is Claude Code. Skills are invoked as /dgs:dgs-<name>, for example /dgs:dgs-mode, /dgs:dgs-setup, /dgs:dgs-help. Subagents are spawned with the Agent tool. The model rule file is ~/.claude/rules/dgs-models.md.
- Sibling skill files are at ../dgs-<name>/SKILL.md. Playbooks of the router are at ../dgs-mode/playbooks/<title>.md.
- Before commit, the DGS step is the dgs-no-comments skill plus the DGS verification run. Driving the real app (control-ui, control-cli) maps to the project verification skill that dgs-create-verification-skill writes. Opening a PR maps to the dgs-ship skill. Merging and deploying belong to the DGS judging pipeline.
- Features that exist only in the other editor (Custom Modes, Plan Mode, Option+Enter, Agents Window, Bugbot, Automations, cloud agents, its /loop and create-skill built-ins, its team-kit plugin, its marketplace, its docs site) have no DGS counterpart. Drop the sentence or the clause that depends on them, or delete the whole line with null when nothing useful is left.
- A model seat that named a non-Claude vendor model becomes inherit-parent (the session model). Do not mention other vendors or their model names.
- Links to docs/guide pages, README.md, docs/harness, automate-me, or make-bot-ui point at files that do not exist. Remove those links (keep plain text only when it still helps) or delete the line.

Rules:
- Keep the meaning of everything that still applies. Do not add new instructions or claims.
- A replacement must not be more than twice as long as the original line.
- Never write these strings in any case: pstack, poteto, potato, cursor, Lauren, anysphere, grok, gemini. Never write the name Tan (the color name tan is fine).
- Never use em dash or en dash characters.
- Keep markdown structure (list markers, table pipes, indentation) so the file still renders.

Input: JSON array of {hash, original, transformed, problems}. "transformed" is what the line looks like after automatic renaming; write your replacement in that renamed vocabulary.
Output: only one JSON object mapping each hash to its replacement string, or null to delete the line. No prose, no code fence.`;

// 사람 컴퓨터에서는 키를 지워 Claude 로그인으로 부른다. GitHub Actions 에는 로그인이 없어 키를 남긴다.
export function claudeEnv(base = process.env) {
  const env = { ...base };
  if (env.GITHUB_ACTIONS !== 'true') delete env.ANTHROPIC_API_KEY;
  return env;
}

function runClaude(prompt, model) {
  return new Promise((resolve) => {
    const env = claudeEnv();
    const child = spawn('claude', ['-p', '--model', model, '--output-format', 'json', '--tools', '', '--no-session-persistence', '--strict-mcp-config'], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out, err }));
    child.stdin.end(prompt);
  });
}

export function parseDraft(text) {
  let body = String(text || '');
  try {
    const wrapper = JSON.parse(body);
    if (wrapper && typeof wrapper.result === 'string') body = wrapper.result;
  } catch {}
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function validateDraft(item, replacement, map, keys, onDisk) {
  if (replacement === null) return [];
  if (typeof replacement !== 'string') return ['문자열이나 null이 아님'];
  if (replacement.length > Math.max(2 * item.line.length, 1)) return ['원본보다 2배 넘게 김'];
  if (/[\u2013\u2014]/.test(replacement)) return ['긴 줄표 사용'];
  const problems = [];
  for (const part of replacement.split('\n')) {
    const t = transformLine(part, map);
    if (t !== null) problems.push(...lineProblems(t, item.target, keys, map, onDisk));
  }
  return problems;
}

function writePatches(source, patches, patchesDir = PATCHES) {
  const file = patchFile(source, patchesDir);
  const keys = Object.keys(patches).sort();
  if (!keys.length) {
    fs.rmSync(file, { force: true });
    return;
  }
  const sorted = {};
  for (const k of keys) sorted[k] = patches[k];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(sorted, null, 2) + '\n');
}

export function prunePatches(map, patchesDir = PATCHES) {
  const outputs = buildOutputs({ map, patchesDir });
  const bySource = new Map();
  for (const p of outputs.patchIssues) {
    if (p.why !== '맞지 않는 패치') continue;
    if (!bySource.has(p.source)) bySource.set(p.source, []);
    bySource.get(p.source).push(p.hash);
  }
  for (const [source, hashes] of bySource) {
    const patches = loadPatches(source, patchesDir);
    for (const h of hashes) delete patches[h];
    writePatches(source, patches, patchesDir);
  }
}

async function pool(items, jobs, fn) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  });
  await Promise.all(workers);
}

export async function draftPatches(map, { model = 'opus', jobs = 4, tries = 3 } = {}) {
  prunePatches(map);
  const reasons = new Map();
  for (let attempt = 1; attempt <= tries; attempt++) {
    const outputs = buildOutputs({ map });
    const items = needsWork({ map, outputs });
    console.log(`패치 초안 ${attempt}회차: 처리 필요 ${items.length}줄`);
    if (!items.length) return 0;
    const keys = new Set(outputs.keys());
    const onDisk = (rel) => fs.existsSync(path.join(PLUGIN, rel));
    const bySource = new Map();
    for (const it of items) {
      if (!bySource.has(it.source)) bySource.set(it.source, []);
      bySource.get(it.source).push(it);
    }
    await pool([...bySource.entries()], jobs, async ([source, list]) => {
      const payload = list.map((it) => ({
        hash: it.hash,
        original: it.line,
        transformed: it.transformed,
        problems: [...it.problems, ...(reasons.get(it.hash) || []).map((r) => `previous attempt rejected: ${r}`)],
      }));
      const prompt = `${DRAFT_PROMPT}\n\nFile: ${list[0].target}\n\n${JSON.stringify(payload, null, 2)}\n`;
      const r = await runClaude(prompt, model);
      const draft = r.code === 0 ? parseDraft(r.out) : null;
      if (!draft) {
        console.log(`  ${source}: 응답을 읽지 못함 (종료 코드 ${r.code})`);
        return;
      }
      const patches = loadPatches(source);
      let accepted = 0;
      for (const it of list) {
        if (!Object.prototype.hasOwnProperty.call(draft, it.hash)) continue;
        const problems = validateDraft(it, draft[it.hash], map, keys, onDisk);
        if (problems.length) {
          reasons.set(it.hash, problems);
          continue;
        }
        patches[it.hash] = draft[it.hash];
        reasons.delete(it.hash);
        accepted++;
      }
      writePatches(source, patches);
      console.log(`  ${source}: ${accepted}/${list.length}줄 반영`);
    });
  }
  const left = needsWork({ map, outputs: buildOutputs({ map }) });
  console.log(`패치 초안 끝: 남은 처리 필요 ${left.length}줄`);
  return left.length;
}

export function parseArgs(argv) {
  const args = { from: null, check: false, draft: false, model: 'opus', jobs: 4 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--from') args.from = argv[++i];
    else if (argv[i] === '--check') args.check = true;
    else if (argv[i] === '--draft-patches') args.draft = true;
    else if (argv[i] === '--model') args.model = argv[++i];
    else if (argv[i] === '--jobs') args.jobs = Number(argv[++i]) || 4;
  }
  return args;
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.from) {
    const r = importUpstream(path.resolve(args.from), loadMap(path.join(VENDOR, 'rename-map.json'), UPSTREAM));
    console.log(`원본 ${r.version || '(버전 모름)'} 들여옴: 바뀐 파일 ${r.changed.length}, 새 파일 ${r.added.length}, 사라진 파일 ${r.removed.length}`);
    for (const f of r.changed) console.log(`  바뀜 ${f}`);
    for (const f of r.removed) console.log(`  사라짐 ${f}`);
  }
  const map = loadMap(path.join(VENDOR, 'rename-map.json'), UPSTREAM);
  if (args.draft) await draftPatches(map, args);
  const outputs = buildOutputs({ map });
  if (args.check) {
    const result = runCheck(map, { outputs });
    console.log(formatCheck(result));
    return result.banned.length || result.links.length || result.stale.length || result.patchIssues.length ? 1 : 0;
  }
  writeOutputs(outputs);
  const result = runCheck(map);
  console.log(`생성 ${outputs.size}개 파일`);
  console.log(formatCheck(result));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(err && err.stack ? err.stack : String(err));
      process.exitCode = 2;
    },
  );
}
