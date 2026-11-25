import fs from 'node:fs';
import path from 'node:path';

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

export function cleanMessage(msg, max = 600) {
  const text = String(msg || '').replace(ANSI, '').trim();
  const firstLines = text.split('\n').slice(0, 6).join('\n').trim();
  return firstLines.length > max ? firstLines.slice(0, max - 1) + '…' : firstLines;
}

function pickAttachment(attachments, kind) {
  const list = Array.isArray(attachments) ? attachments : [];
  const found = list.filter((a) => {
    if (!a || !a.path) return false;
    const ct = String(a.contentType || '');
    if (kind === 'video') return ct.startsWith('video/') || a.name === 'video';
    return ct.startsWith('image/') || a.name === 'screenshot';
  });
  return found.length ? found[found.length - 1].path : null;
}

export function parseJsonReport(report) {
  const out = { total: 0, passed: 0, failed: 0, skipped: 0, flaky: 0, failures: [] };
  if (!report || typeof report !== 'object') return null;
  const walk = (suite, titles) => {
    const fileTitle = suite.file ? path.basename(suite.file) : null;
    const isFileSuite = Boolean(suite.file) && (!titles.length || suite.title === suite.file || path.basename(suite.title || '') === fileTitle);
    const nextTitles = isFileSuite ? [fileTitle] : suite.title ? [...titles, suite.title] : titles;
    for (const spec of suite.specs || []) {
      for (const test of spec.tests || []) {
        out.total += 1;
        const status = test.status;
        if (status === 'skipped') { out.skipped += 1; continue; }
        if (status === 'flaky') { out.flaky += 1; out.passed += 1; continue; }
        if (status === 'expected') { out.passed += 1; continue; }
        out.failed += 1;
        const results = Array.isArray(test.results) ? test.results : [];
        const last = results[results.length - 1] || {};
        const errors = last.errors || (last.error ? [last.error] : []);
        const project = test.projectName ? ` [${test.projectName}]` : '';
        out.failures.push({
          testId: [...nextTitles, spec.title].filter(Boolean).join(' > ') + project,
          title: spec.title,
          message: cleanMessage(errors[0] && (errors[0].message || errors[0].value)),
          video: pickAttachment(last.attachments, 'video'),
          screenshot: pickAttachment(last.attachments, 'screenshot'),
        });
      }
    }
    for (const child of suite.suites || []) walk(child, nextTitles);
  };
  for (const s of report.suites || []) walk(s, []);
  return out;
}

export function scanResultsDir(dir) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
  const groups = new Map();
  for (const name of entries) {
    const full = path.join(dir, name);
    let files = [];
    try {
      files = fs.readdirSync(full);
    } catch {
      continue;
    }
    const shots = files.filter((f) => /^test-failed-\d+\.png$/.test(f)).sort();
    const failed = shots.length > 0 || files.includes('error-context.md');
    const m = /^(.*?)-retry(\d+)$/.exec(name);
    const key = m ? m[1] : name;
    const attempt = m ? Number(m[2]) : 0;
    const prev = groups.get(key);
    if (prev && prev.attempt > attempt) continue;
    let message = '';
    if (files.includes('error-context.md')) {
      try {
        message = cleanMessage(fs.readFileSync(path.join(full, 'error-context.md'), 'utf8'), 400);
      } catch {}
    }
    groups.set(key, {
      attempt,
      failed,
      testId: key,
      title: key,
      message,
      video: files.includes('video.webm') ? path.join(full, 'video.webm') : null,
      screenshot: shots.length ? path.join(full, shots[shots.length - 1]) : null,
    });
  }
  return [...groups.values()].filter((g) => g.failed).map(({ attempt, failed, ...rest }) => rest);
}

export function parseCounts(output) {
  const text = String(output || '').replace(ANSI, '');
  const num = (re) => {
    const m = re.exec(text);
    return m ? Number(m[1]) : null;
  };
  const vitestPassed = num(/Tests\s+(?:\d+\s+failed\s*\|\s*)?(\d+)\s+passed/);
  const vitestFailed = num(/Tests\s+(\d+)\s+failed/);
  const jestPassed = num(/Tests:\s+(?:\d+\s+failed,\s+)?(?:\d+\s+skipped,\s+)?(\d+)\s+passed/);
  const jestFailed = num(/Tests:\s+(\d+)\s+failed/);
  const pwPassed = num(/^\s*(\d+)\s+passed\b/m);
  const pwFailed = num(/^\s*(\d+)\s+failed\b/m);
  const passed = vitestPassed ?? jestPassed ?? pwPassed;
  const failed = vitestFailed ?? jestFailed ?? pwFailed;
  if (passed === null && failed === null) return null;
  return { passed: passed || 0, failed: failed || 0 };
}

export function summarize(counts, ok, exitCode) {
  if (counts) {
    const total = counts.passed + counts.failed;
    if (counts.failed > 0) return `${total}건 중 ${counts.failed}건 실패`;
    if (total > 0) return `${total}건 통과`;
  }
  return ok ? '통과' : `실패(종료 코드 ${exitCode})`;
}
