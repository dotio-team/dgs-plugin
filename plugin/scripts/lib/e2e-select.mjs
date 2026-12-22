// 큰 변경에서 돌릴 화면 흐름 검사(E2E)를 바뀐 파일로 고른다. 바뀐 기능의 E2E 와 밀접한 곳(같은 기능의 다른 앱,
// 연결된 기능, 기본 점검)만 돌리고, 기능을 특정할 수 없는 변경(레이아웃, 공용 부품 등)은 그 앱의 E2E 를 모두 돌린다.
// E2E 파일 이름은 "<앱>-<기능>[.<종류>].spec.ts" 모양을 가정한다(예: admin-quotation.mutation.spec.ts).
import { matchAny } from './glob.mjs';

const GENERIC = new Set(['src', 'app', 'apps', 'frontend', 'backend', 'main', 'java', 'kotlin', 'resources', 'components', 'component',
  'ui', 'index', 'tsx', 'ts', 'js', 'jsx', 'css', 'lib', 'shared', 'entities', 'entity', 'features', 'feature', 'widgets', 'widget', 'pages', 'page',
  'api', 'model', 'models', 'test', 'tests', 'spec', 'visual', 'mutation', 'service', 'controller', 'repository', 'dto', 'request', 'response',
  'impl', 'config', 'util', 'utils', 'hooks', 'hook', 'use', 'package', 'packages', 'core', 'domain', 'web', 'layout', 'route', 'routes', 'e2e']);

const singular = (w) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** 경로에서 기능 이름 후보를 뽑는다(구분자와 camelCase 로 나누고, 복수형은 단수로). ignore 는 고객사 설정의 select.ignore(패키지 이름 등). */
export function tokensOf(text, ignore = []) {
  return new Set(String(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !GENERIC.has(w) && !ignore.includes(w))
    .map(singular));
}

/**
 * @param {string[]} changed 바뀐 파일(저장소 기준 경로)
 * @param {string[]} specs E2E 파일 이름(예: admin-quotation.spec.ts)
 * @param {{ apps: Record<string, string[]>, shared?: string[], specDir: string, always?: string[], related?: Record<string, string[]> }} select
 * @param {(name: string) => string[]} usersOf E2E 폴더의 보조 파일을 쓰는 E2E 파일 이름
 * @returns {{ specs: string[] | null, why: string }} specs 가 null 이면 전체를 돌린다
 */
export function selectE2e(changed, specs, select, usersOf = () => []) {
  const apps = Object.keys(select.apps);
  const appOf = (spec) => apps.find((a) => spec.startsWith(`${a}-`)) ?? null;
  const domainOf = (spec) => tokensOf(spec.replace(/\.spec\.[tj]sx?$/, '').replace(new RegExp(`^(${apps.join('|')})-`), ''));
  const always = new Set((select.always ?? []).flatMap((name) => specs.filter((s) => s.replace(/\.spec\.[tj]sx?$/, '') === name)));
  const picked = new Set(always);
  const direct = new Set(); // E2E 자체나 그 기준 이미지가 바뀐 것. 상한을 넘어도 뺄 수 없다.
  const reasons = [];
  const dir = select.specDir.replace(/\/$/, '');
  for (const file of changed) {
    if (file.startsWith(`${dir}/`)) {
      const name = file.slice(dir.length + 1);
      // 기준 이미지는 "<...>/<E2E 파일 이름>/<이미지>" 에 있다. 이 명령이 돌리지 않는 E2E(지운 것, 다른 설정의 것)면 볼 것이 없다.
      const owner = name.split('/').find((part) => /\.spec\.[tj]sx?$/.test(part));
      if (owner) { if (specs.includes(owner)) direct.add(owner); continue; }
      const users = usersOf(name);
      if (users.length && users.length <= (select.max ?? 0)) { for (const s of users) direct.add(s); continue; }
      return { specs: null, why: `E2E 공용 코드가 바뀜(${file})` };
    }
  }
  for (const s of direct) picked.add(s);
  const touched = new Map(); // 앱 → 기능 이름 집합(없으면 기능을 특정 못함)
  for (const file of changed.filter((f) => !f.startsWith(`${dir}/`))) {
    const inApps = apps.filter((a) => matchAny(file, select.apps[a]));
    const targets = inApps.length ? inApps : matchAny(file, select.shared ?? []) ? apps : [];
    const tokens = tokensOf(file, select.ignore ?? []);
    for (const t of [...tokens]) for (const r of select.related?.[t] ?? []) tokens.add(singular(r));
    // 어느 앱에서든 기능이 특정되면 그 기능의 E2E 만 고른다. 어디에서도 특정되지 않으면(레이아웃, 공용 부품) 해당 앱 전체다.
    const matchedBy = new Map(targets.map((a) => [a, specs.filter((s) => (appOf(s) === a || appOf(s) === null) && [...domainOf(s)].some((d) => tokens.has(d)))]));
    const identified = [...matchedBy.values()].some((m) => m.length);
    for (const a of targets) {
      const set = touched.get(a) ?? new Set();
      for (const s of matchedBy.get(a)) picked.add(s);
      set.add(identified ? 'matched' : 'unknown');
      touched.set(a, set);
    }
  }
  for (const [a, set] of touched) {
    if (set.has('unknown')) {
      for (const s of specs.filter((x) => appOf(x) === a)) picked.add(s);
      reasons.push(`${a}: 기능을 특정할 수 없는 변경이 있어 전체`);
    } else reasons.push(`${a}: 바뀐 기능과 밀접한 곳만`);
  }
  if (!touched.size && !direct.size) return { specs: [], why: '화면과 관련된 변경 없음' };
  // 작업 중 기다림이 길어지지 않게 상한을 둔다. 넘으면(공용 부품·레이아웃 변경 등) 기본 점검과 주요 화면, 직접 바뀐 E2E 만 돌린다.
  if (select.max && picked.size > select.max) {
    const names = new Set([...(select.always ?? []), ...(select.onTooMany ?? [])]);
    const small = specs.filter((s) => direct.has(s) || names.has(s.replace(/\.spec\.[tj]sx?$/, '')));
    return { specs: small.sort(), why: `고른 E2E ${picked.size}개가 상한 ${select.max}개를 넘어 기본 점검과 주요 화면만(${reasons.join(', ')})`, capped: picked.size };
  }
  return { specs: [...picked].sort(), why: reasons.join(', ') || '바뀐 E2E 만' };
}

/** E2E 폴더 파일들의 상대 import 를 따라가, 보조 파일을 (다른 보조 파일을 거쳐서라도) 쓰는 E2E 파일을 찾는다. sources: 파일 이름 → 내용 */
export function specUsers(sources) {
  const uses = new Map(Object.entries(sources).map(([name, text]) => [name, [...text.matchAll(/(?:from|import|require\()\s*['"]\.\/([^'"]+)['"]/g)]
    .map((m) => [m[1], `${m[1]}.ts`, `${m[1]}.tsx`, `${m[1]}.js`].find((n) => n in sources)).filter(Boolean)]));
  return (target) => Object.keys(sources).filter((name) => {
    if (!/\.spec\.[tj]sx?$/.test(name)) return false;
    const seen = new Set();
    const queue = [name];
    while (queue.length) for (const n of uses.get(queue.pop()) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    return seen.has(target);
  });
}
