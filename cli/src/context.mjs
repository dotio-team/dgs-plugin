// 실행 환경을 한 덩어리로 모은다. 테스트는 이 값을 갈아 끼운다.
import os from 'node:os';
import path from 'node:path';
import { defaultExec } from './prereqs.mjs';

export function makeContext(overrides = {}) {
  const env = overrides.env || process.env;
  const home = overrides.home || os.homedir();
  return {
    cwd: process.cwd(),
    env,
    exec: defaultExec,
    out: (line = '') => process.stdout.write(`${line}\n`),
    banner: async () => {},
    confirm: null, // async (질문) => boolean, 없으면 묻지 않는다
    nodeVersion: process.versions.node,
    claudeDir: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    dgsHome: env.DGS_HOME || path.join(home, '.dgs'),
    version: '0.0.0',
    ...overrides,
  };
}
