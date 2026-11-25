import fs from 'node:fs';
import path from 'node:path';

/** .gitignore 에 entry 가 없으면 한 줄 추가한다. 바꿨으면 true. */
export function ensureGitignore(root, entry) {
  const file = path.join(root, '.gitignore');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const bare = entry.replace(/^\//, '').replace(/\/$/, '');
  const has = text.split(/\r?\n/).some((l) => {
    const t = l.trim().replace(/^\//, '').replace(/\/$/, '');
    return t === bare;
  });
  if (has) return false;
  const sep = text === '' || text.endsWith('\n') ? '' : '\n';
  fs.writeFileSync(file, `${text}${sep}${entry}\n`);
  return true;
}
