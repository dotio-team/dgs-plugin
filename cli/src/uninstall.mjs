import path from 'node:path';
import { applyUninstall, backupFileFor, readSettings, SettingsError } from './settings.mjs';
import { MARKETPLACE_NAME, inspectSource, SourceError } from './plugin-source.mjs';
import { projectRoot, settingsFileFor, claudeKnows } from './install.mjs';
import { removeModels } from './models.mjs';
import { okLine, failLine, noteLine, hintLine, tag } from './ui.mjs';

export async function runUninstall(ctx, opts = {}) {
  const root = projectRoot(ctx);
  if (!root) {
    ctx.out(failLine('git 저장소가 아닙니다', ''));
    return 1;
  }
  ctx.out(tag('제거 중'));
  let changed = false;
  let failed = false;
  const ids = new Set();
  const mps = new Set([MARKETPLACE_NAME]);
  if (opts.pluginSource) {
    try {
      const s = inspectSource(opts.pluginSource, { cwd: ctx.cwd, dgsHome: ctx.dgsHome });
      ids.add(s.pluginId); mps.add(s.marketplaceName);
    } catch (e) { if (!(e instanceof SourceError)) throw e; }
  }
  try {
    for (const scope of ['project', 'local']) {
      const file = settingsFileFor(root, scope);
      const { data } = readSettings(file);
      for (const id of Object.keys(data.enabledPlugins || {})) {
        if (id.endsWith(`@${MARKETPLACE_NAME}`)) ids.add(id);
      }
    }
    const claudeOk = ctx.exec('claude', ['--version'], { cwd: root }).status === 0;
    for (const scope of ['project', 'local']) {
      const file = settingsFileFor(root, scope);
      const rel = path.relative(root, file);
      // claude 쪽 설치 기록 먼저 정리 (자기 설정 파일도 같이 고친다)
      if (claudeOk) {
        for (const id of ids) {
          const known = claudeKnows(ctx.claudeDir, { marketplaceName: MARKETPLACE_NAME, pluginId: id });
          const { data } = readSettings(file);
          if (known.plugin && data.enabledPlugins && Object.hasOwn(data.enabledPlugins, id)) {
            const r = ctx.exec('claude', ['plugin', 'uninstall', id, '--scope', scope], { cwd: root, env: { CLAUDE_CONFIG_DIR: ctx.claudeDir }, timeout: 120000 });
            if (r.error || r.status !== 0) {
              failed = true;
              ctx.out(failLine('Claude Code 플러그인 제거', `${id} 실패`));
              ctx.out(hintLine((r.stderr || r.stdout || String(r.error || '')).trim().split('\n')[0]));
              ctx.out(hintLine(`직접 실행: claude plugin uninstall ${id} --scope ${scope}`));
            }
          }
        }
      }
      const res = applyUninstall(file, { marketplaceName: [...mps], pluginId: [...ids], backupFile: backupFileFor(ctx.dgsHome, file) });
      if (res.status === 'unchanged') ctx.out(noteLine(rel, '되돌릴 것이 없습니다'));
      else {
        changed = true;
        ctx.out(okLine(rel, `${res.changes.join(', ')} 제거${res.status === 'removed' ? ' (빈 파일이라 삭제)' : ''}`));
      }
    }
  } catch (e) {
    if (e instanceof SettingsError) { ctx.out(failLine('설정 파일', '')); ctx.out(hintLine(e.message)); return 1; }
    throw e;
  }
  const models = removeModels(ctx.claudeDir);
  if (models.status === 'removed') { changed = true; ctx.out(okLine('역할별 모델 설정', `${models.file} 제거`)); }
  else if (models.status === 'kept') ctx.out(noteLine('역할별 모델 설정', 'dgs install 이 만든 파일이 아니라 그대로 두었습니다'));
  ctx.out(hintLine('.dgs/ 폴더와 .gitignore 는 그대로 두었습니다.'));
  if (failed) {
    ctx.out(failLine('제거를 마치지 못했습니다', '위 명령을 직접 실행한 뒤 다시 확인해 주세요'));
    return 1;
  }
  ctx.out(changed ? `${tag('제거했습니다.')}` : '이미 제거되어 있어서 바꾼 것이 없습니다.');
  return 0;
}
