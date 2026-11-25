#!/usr/bin/env node
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { findConfigRoot, markMode } from './lib/repo.mjs';

export function parseArgs(argv) {
  const args = { choice: null, session: null, cwd: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--session') args.session = argv[++i];
    else if (argv[i] === '--cwd') args.cwd = argv[++i];
    else if (!args.choice) args.choice = argv[i];
  }
  return args;
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.choice !== 'mode' && args.choice !== 'fast') {
    console.error('사용법: node mode.mjs mode|fast [--session <세션 id>] [--cwd <저장소 경로>]');
    return 2;
  }
  const root = findConfigRoot(args.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (!root) {
    console.log('dgs.config.json이 없는 저장소라 기록하지 않았습니다.');
    return 0;
  }
  const session = args.session || process.env.CLAUDE_SESSION_ID || '_last';
  if (args.choice === 'mode') {
    markMode(root, session, { choice: 'mode', active: true });
    console.log('DGS Mode로 진행합니다. 기록했습니다.');
  } else {
    markMode(root, session, { choice: 'fast' });
    console.log('바로 진행합니다. 기록했습니다.');
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = main();
}
