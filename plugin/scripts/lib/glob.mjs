const cache = new Map();

export function globToRegExp(glob) {
  if (cache.has(glob)) return cache.get(glob);
  let src = '';
  let i = 0;
  const g = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  while (i < g.length) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        const atStart = i === 0 || g[i - 1] === '/';
        const atEnd = i + 2 === g.length;
        const beforeSlash = g[i + 2] === '/';
        if (atStart && beforeSlash) {
          src += '(?:.*/)?';
          i += 3;
          continue;
        }
        if (atStart && atEnd) {
          if (src.endsWith('/')) {
            src = src.slice(0, -1) + '(?:/.*)?';
          } else {
            src += '.*';
          }
          i += 2;
          continue;
        }
        src += '[^/]*';
        i += 2;
        continue;
      }
      src += '[^/]*';
      i += 1;
      continue;
    }
    if (c === '?') {
      src += '[^/]';
      i += 1;
      continue;
    }
    src += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    i += 1;
  }
  const re = new RegExp(`^${src}$`);
  cache.set(glob, re);
  return re;
}

export function matchGlob(file, glob) {
  const f = String(file).replace(/\\/g, '/').replace(/^\.\//, '');
  return globToRegExp(glob).test(f);
}

export function matchAny(file, globs) {
  if (!Array.isArray(globs)) return false;
  return globs.some((g) => typeof g === 'string' && matchGlob(file, g));
}
