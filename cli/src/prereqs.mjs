// 사전 점검. exec 를 주입해서 테스트가 이 컴퓨터에 의존하지 않게 한다.
import { spawnSync } from 'node:child_process';

export function defaultExec(cmd, args = [], opts = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    cwd: opts.cwd,
    env: opts.env ? { ...process.env, ...opts.env } : process.env,
    timeout: opts.timeout ?? 20000,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error || null };
}

const missing = (r) => Boolean(r.error && r.error.code === 'ENOENT');
const okRun = (r) => !r.error && r.status === 0;
const firstLine = (s) => String(s || '').split('\n').find((l) => l.trim()) || '';

export function parseMajor(v) {
  const m = /^v?(\d+)/.exec(String(v || ''));
  return m ? Number(m[1]) : 0;
}

/**
 * 모든 점검 결과를 배열로 돌려준다.
 * 항목: { id, label, required, ok, detail, hint }
 */
export function checkAll({ exec = defaultExec, nodeVersion = process.versions.node, cwd = process.cwd() } = {}) {
  const out = [];

  // git 저장소
  const gitV = exec('git', ['--version'], { cwd });
  if (missing(gitV)) {
    out.push({ id: 'git', label: 'git 저장소', required: true, ok: false, detail: 'git 이 설치되어 있지 않습니다', hint: '설치: brew install git' });
  } else {
    const inside = exec('git', ['rev-parse', '--is-inside-work-tree'], { cwd });
    const yes = okRun(inside) && inside.stdout.trim() === 'true';
    out.push({
      id: 'git', label: 'git 저장소', required: true, ok: yes,
      detail: yes ? '저장소 안에서 실행 중' : '이 폴더는 git 저장소가 아닙니다',
      hint: yes ? '' : '고객 저장소 폴더 안으로 이동한 뒤 다시 실행해 주세요. (cd 저장소폴더)',
    });
  }

  // Node
  const major = parseMajor(nodeVersion);
  out.push({
    id: 'node', label: 'Node.js 18 이상', required: true, ok: major >= 18,
    detail: major >= 18 ? `v${String(nodeVersion).replace(/^v/, '')}` : `현재 v${String(nodeVersion).replace(/^v/, '')} (너무 낮습니다)`,
    hint: major >= 18 ? '' : '설치: brew install node',
  });

  // claude
  const cl = exec('claude', ['--version'], { cwd });
  out.push({
    id: 'claude', label: 'Claude Code', required: true, ok: okRun(cl),
    detail: okRun(cl) ? firstLine(cl.stdout) : 'claude 명령을 찾지 못했습니다',
    hint: okRun(cl) ? '' : '설치: curl -fsSL https://claude.ai/install.sh | bash  (또는 brew install --cask claude-code)',
  });

  // gh
  const ghV = exec('gh', ['--version'], { cwd });
  if (missing(ghV) || !okRun(ghV)) {
    out.push({ id: 'gh', label: 'GitHub 로그인(gh)', required: true, ok: false, detail: 'gh 가 설치되어 있지 않습니다', hint: '설치: brew install gh  그다음 gh auth login' });
  } else {
    const auth = exec('gh', ['auth', 'status'], { cwd });
    out.push({
      id: 'gh', label: 'GitHub 로그인(gh)', required: true, ok: okRun(auth),
      detail: okRun(auth) ? '로그인되어 있음' : 'gh 에 로그인되어 있지 않습니다',
      hint: okRun(auth) ? '' : '로그인: gh auth login',
    });
  }

  // Docker
  const dk = exec('docker', ['--version'], { cwd });
  if (missing(dk) || !okRun(dk)) {
    out.push({
      id: 'docker', label: 'Docker', required: false, ok: false,
      detail: 'Docker 가 설치되어 있지 않습니다. 없으면 백엔드 테스트는 내 컴퓨터에서 돌리지 못하고, push 뒤 도티오 판정 단계에서만 확인됩니다',
      hint: '설치: brew install --cask docker  그다음 Docker Desktop 을 한 번 열어 주세요',
    });
  } else {
    const info = exec('docker', ['info'], { cwd, timeout: 15000 });
    out.push({
      id: 'docker', label: 'Docker', required: false, ok: okRun(info),
      detail: okRun(info) ? '실행 중' : '설치되어 있지만 꺼져 있습니다',
      hint: okRun(info) ? '' : 'Docker Desktop 앱을 열고 고래 아이콘이 멈출 때까지 기다려 주세요',
    });
  }

  // ffmpeg
  const ff = exec('ffmpeg', ['-version'], { cwd });
  out.push({
    id: 'ffmpeg', label: 'ffmpeg', required: false, ok: okRun(ff),
    detail: okRun(ff) ? firstLine(ff.stdout).slice(0, 40) : 'ffmpeg 가 없습니다. 없으면 실패 화면이 GIF 대신 영상 파일로 들어갑니다',
    hint: okRun(ff) ? '' : '설치: brew install ffmpeg',
  });

  return out;
}

export const requiredFailed = (results) => results.filter((r) => r.required && !r.ok);
