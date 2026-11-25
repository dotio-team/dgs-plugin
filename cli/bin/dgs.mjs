#!/usr/bin/env node
import { main } from '../src/cli.mjs';

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err) => {
    console.error(`DOTIO 예상하지 못한 오류가 났습니다: ${err && err.message ? err.message : err}`);
    process.exitCode = 1;
  },
);
