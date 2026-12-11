#!/usr/bin/env node
// 화면 비교(AS-IS / TO-BE): 바뀐 화면을 바뀌기 전(운영)과 바뀐 뒤(로컬)로 찍어 .dgs/compare/ 에 모은다.
// 보고서 생성기(report.mjs)가 이 기록을 읽어 보고서 맨 앞에 나란히 보여 준다.
//
//   node compare.mjs capture --label "FAQ 하단" --site customer --path /faq [--mobile] [--selector footer]
//   node compare.mjs capture --label "FAQ 하단" --before https://... --after http://localhost:3000/faq
//   node compare.mjs add --label "판매자 정산 화면" --before before.png --after after.png
//   node compare.mjs add --label "견적서 1쪽" --before 바뀌기전.pdf --after 바뀐뒤.pdf [--page 1]
//   node compare.mjs list | clear
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { findConfigRoot, loadConfig } from './lib/repo.mjs';

function currentBranch(repoDir) {
  const r = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir, encoding: 'utf8' });
  const b = r.status === 0 ? r.stdout.trim() : '';
  return b && b !== 'HEAD' ? b : null;
}

export const VIEWPORTS = { desktop: '1440,900', mobile: '390,844' };

export function slug(text) {
  const s = String(text || '').toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, 40) || 'screen';
}

export function branchKey(branch) {
  return slug(branch || 'detached').replace(/[가-힣]/g, '') || 'detached';
}

export function compareDir(repoDir, branch) {
  return path.join(repoDir, '.dgs', 'compare', branchKey(branch));
}

export function loadCompare(repoDir, branch) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(compareDir(repoDir, branch), 'compare.json'), 'utf8'));
    return Array.isArray(data.entries) ? data.entries : [];
  } catch {
    return [];
  }
}

function saveCompare(repoDir, branch, entries) {
  const dir = compareDir(repoDir, branch);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'compare.json');
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify({ schema: 1, branch, entries }, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

// 같은 이름과 화면 크기로 다시 찍으면 앞의 기록을 바꾼다(고친 뒤 다시 찍는 경우).
export function upsertEntry(entries, entry) {
  const rest = entries.filter((e) => !(e.label === entry.label && e.viewport === entry.viewport));
  return [...rest, entry];
}

export function resolveUrls({ site, pagePath, before, after }, config) {
  if (before && after) return { before, after };
  const sites = config?.compare?.sites || {};
  const s = sites[site];
  if (!s) throw new Error(`--before 와 --after 를 주거나, dgs.config.json 의 compare.sites 에 있는 --site 를 주세요(있는 것: ${Object.keys(sites).join(', ') || '없음'}).`);
  const join = (base) => new URL(pagePath || '/', base).href;
  return { before: before || join(s.before), after: after || join(s.after) };
}

// Playwright 가 설치된 폴더: 설정 값, 저장소 루트, 바로 아래 폴더 순서로 찾는다(예: frontend/).
export function findPlaywrightDir(repoDir, configured) {
  const has = (dir) => fs.existsSync(path.join(dir, 'node_modules', '.bin', 'playwright'));
  if (configured) return path.join(repoDir, configured);
  if (has(repoDir)) return repoDir;
  for (const name of fs.readdirSync(repoDir).sort()) {
    const dir = path.join(repoDir, name);
    if (!name.startsWith('.') && name !== 'node_modules' && fs.statSync(dir).isDirectory() && has(dir)) return dir;
  }
  return repoDir;
}

// 고객 저장소에 설치된 playwright 라이브러리로 찍는다. 스크롤해야 불러오는 구역이 비지 않도록 끝까지 내린 뒤 찍고,
// selector 를 주면 그 영역만 찍는다.
const SHOOT_SCRIPT = `
import { createRequire } from 'node:module';
import path from 'node:path';
const req = createRequire(path.join(process.cwd(), 'package.json'));
const load = (name) => { try { return req(name); } catch { return null; } };
const { chromium } = load('playwright') || load('@playwright/test') || (() => { throw new Error('playwright 또는 @playwright/test 를 찾지 못했습니다'); })();
const [w, h] = process.env.DGS_VIEWPORT.split(',').map(Number);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: w < 600, hasTouch: w < 600 });
  await page.goto(process.env.DGS_URL, { waitUntil: 'networkidle', timeout: 60000 });
  for (let y = 0, i = 0; i < 60; i += 1) {
    const total = await page.evaluate(() => document.documentElement.scrollHeight);
    if (y >= total) break;
    y += h;
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(800);
  const target = process.env.DGS_SELECTOR ? page.locator(process.env.DGS_SELECTOR).first() : page;
  await target.screenshot(process.env.DGS_SELECTOR ? { path: process.env.DGS_OUT } : { path: process.env.DGS_OUT, fullPage: true });
} finally {
  await browser.close();
}
`;

function screenshot({ url, out, viewport, cwd, selector }) {
  const env = { ...process.env, DGS_URL: url, DGS_OUT: out, DGS_VIEWPORT: viewport, DGS_SELECTOR: selector || '' };
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', SHOOT_SCRIPT], { cwd, env, encoding: 'utf8', timeout: 180000 });
  if (r.status !== 0 || !fs.existsSync(out)) {
    const why = `${r.stderr || ''}${r.stdout || ''}`.trim().split('\n').filter(Boolean).slice(-3).join(' ');
    throw new Error(`화면을 찍지 못했습니다(${url}): ${why || `종료 코드 ${r.status}`}`);
  }
}

// 견적서 같은 PDF 는 지정한 쪽을 PNG 로 바꿔 화면처럼 비교한다. poppler(pdftoppm)를 쓰고, 없으면 macOS sips(첫 쪽만)를 쓴다.
export function pdfToPng(pdf, out, page = 1, run = spawnSync) {
  const stem = out.replace(/\.png$/, '');
  const r = run('pdftoppm', ['-png', '-r', '150', '-f', String(page), '-l', String(page), '-singlefile', pdf, stem], { encoding: 'utf8' });
  if (r.status === 0 && fs.existsSync(out)) return;
  if (page === 1 && process.platform === 'darwin') {
    const m = run('sips', ['-s', 'format', 'png', pdf, '--out', out], { encoding: 'utf8' });
    if (m.status === 0 && fs.existsSync(out)) return;
  }
  throw new Error(`PDF 를 이미지로 바꾸지 못했습니다(${pdf}). poppler 를 설치하세요(macOS: brew install poppler).`);
}

function parseArgs(argv) {
  const o = { cmd: argv[0], repo: process.cwd() };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--mobile') o.mobile = true;
    else if (k.startsWith('--')) o[k.slice(2)] = argv[++i];
  }
  return o;
}

export function main(argv = process.argv.slice(2), { shoot = screenshot } = {}) {
  const o = parseArgs(argv);
  const repoDir = findConfigRoot(path.resolve(o.repo)) || path.resolve(o.repo);
  const config = loadConfig(repoDir) || {};
  const branch = currentBranch(repoDir);
  const entries = loadCompare(repoDir, branch);
  if (o.cmd === 'list') {
    for (const e of entries) console.log(`${e.label} (${e.viewport}): ${e.before} → ${e.after}`);
    return 0;
  }
  if (o.cmd === 'clear') {
    fs.rmSync(compareDir(repoDir, branch), { recursive: true, force: true });
    console.log('◆ DOTIO 화면 비교 기록을 지웠습니다.');
    return 0;
  }
  if (o.cmd !== 'capture' && o.cmd !== 'add') {
    console.error('사용법: compare.mjs capture|add|list|clear (파일 맨 위 설명 참고)');
    return 2;
  }
  if (!o.label) {
    console.error('--label 로 화면 이름을 주세요(예: "FAQ 하단 대표번호").');
    return 2;
  }
  const viewport = o.mobile ? 'mobile' : 'desktop';
  const dir = compareDir(repoDir, branch);
  fs.mkdirSync(dir, { recursive: true });
  const stem = `${slug(o.label)}-${viewport}`;
  const files = { before: `${stem}-before.png`, after: `${stem}-after.png` };
  let source;
  if (o.cmd === 'add') {
    for (const side of ['before', 'after']) {
      if (!o[side] || !fs.existsSync(o[side])) {
        console.error(`--${side} 에 있는 이미지 파일을 주세요.`);
        return 2;
      }
      const src = path.resolve(o[side]);
      try {
        if (/\.pdf$/i.test(src)) pdfToPng(src, path.join(dir, files[side]), Number(o.page) || 1);
        else fs.copyFileSync(src, path.join(dir, files[side]));
      } catch (error) {
        console.error(error.message);
        return 1;
      }
    }
    source = { before: 'file', after: 'file', ...(/\.pdf$/i.test(o.before) ? { document: true } : {}) };
  } else {
    let urls;
    try {
      urls = resolveUrls({ site: o.site, pagePath: o.path, before: o.before, after: o.after }, config);
    } catch (error) {
      console.error(error.message);
      return 2;
    }
    const cwd = findPlaywrightDir(repoDir, config.compare?.playwrightDir);
    try {
      for (const side of ['before', 'after']) shoot({ url: urls[side], out: path.join(dir, files[side]), viewport: VIEWPORTS[viewport], cwd, selector: o.selector });
    } catch (error) {
      console.error(error.message);
      return 1;
    }
    source = { ...urls, ...(o.selector ? { selector: o.selector } : {}) };
  }
  saveCompare(repoDir, branch, upsertEntry(entries, { label: o.label, viewport, ...source, files, at: new Date().toISOString() }));
  console.log(`◆ DOTIO 화면 비교를 저장했습니다: ${path.join(dir, files.before)} , ${path.join(dir, files.after)}`);
  console.log('두 이미지를 Read 도구로 직접 열어, 의도한 변화가 보이고 다른 곳이 깨지지 않았는지 확인하세요.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = main();
}
