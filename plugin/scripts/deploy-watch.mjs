#!/usr/bin/env node
// PR 하나가 판정, 병합, dev 배포, 배포 검증을 거치는 것을 지켜본다.
// Claude 가 PR 을 연 뒤 백그라운드로 실행하고, 끝나면 마지막 줄들을 사용자에게 전한다.
//
//   node deploy-watch.mjs [--pr N] [--interval 10] [--once] [--timeout 3600] [--config <dgs.config.json>]
//
// 매 조회마다 .dgs/deploy.json 을 원자적으로 쓴다. 단계가 바뀔 때만 한 줄씩 찍는다.
// 종료 코드: 0 검증 완료(또는 배포할 변경 없음), 1 실패, 2 사용법이나 조회 오류, 3 시간 초과(--once 에서 아직 진행 중이면 3)
import { pathToFileURL } from 'node:url';
import {
  findGh, loadWatchConfig, currentPr, gatherSnapshot, stateFromSnapshot,
  writeDeployState, readDeployState, stageChangeLines, summaryLines, FINAL_RESULTS,
} from './lib/deploy.mjs';

export function parseWatchArgs(argv) {
  const o = { interval: 10, timeout: 3600, once: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const [k, inline] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    const val = () => (inline !== undefined ? inline : argv[++i]);
    if (k === '--pr') o.pr = Number(val());
    else if (k === '--interval') o.interval = Number(val());
    else if (k === '--timeout') o.timeout = Number(val());
    else if (k === '--config') o.config = val();
    else if (k === '--once') o.once = true;
    else o.unknown = a;
  }
  return o;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clock = (d = new Date()) => d.toTimeString().slice(0, 8);

export async function main(argv = process.argv.slice(2), { cwd = process.cwd(), out = (l) => process.stdout.write(`${l}\n`), now = () => Date.now() } = {}) {
  const args = parseWatchArgs(argv);
  if (args.unknown) { out(`알 수 없는 옵션입니다: ${args.unknown}`); return 2; }
  if (args.pr !== undefined && !(Number.isInteger(args.pr) && args.pr > 0)) { out('--pr 은 PR 번호여야 합니다.'); return 2; }
  const interval = Math.max(2, Number.isFinite(args.interval) ? args.interval : 10) * 1000;
  const timeout = Math.max(0, Number.isFinite(args.timeout) ? args.timeout : 3600) * 1000;
  const gh = findGh();

  let setup;
  try { setup = loadWatchConfig({ cwd, configPath: args.config, gh }); } catch (e) { out(`DGS 배포 지켜보기를 시작하지 못했습니다: ${e.message}`); return 2; }
  const pr = args.pr || currentPr({ cwd, repo: setup.repo, gh });
  if (!pr) { out('DGS 배포 지켜보기: 이 브랜치의 PR 을 찾지 못했습니다. --pr 로 번호를 알려 주세요.'); return 2; }

  const started = now();
  const cache = {};
  let prev = readDeployState(setup.root);
  if (prev && prev.pr !== pr) prev = null;
  let prevStages = null;
  let lastError = null;
  out(`DGS 배포 지켜보기 시작: ${setup.repo} PR #${pr} (배포 브랜치 ${setup.deploy.branch})`);

  for (;;) {
    let state = null;
    try {
      const snap = await gatherSnapshot({ repo: setup.repo, pr, gh, deploy: setup.deploy, cache, now: now(), cwd });
      state = stateFromSnapshot(snap, prev);
      lastError = null;
    } catch (e) {
      if (e.message !== lastError) out(`${clock()} GitHub 조회 실패, 다시 시도합니다: ${e.message}`);
      lastError = e.message;
      if (!prevStages && (args.once || /Could not resolve|no pull requests? found/i.test(e.message))) {
        out(`DGS 배포 지켜보기: PR #${pr} 상태를 읽지 못했습니다. ${e.message}`);
        return 2;
      }
    }

    if (state) {
      if (!prevStages) out(`PR #${pr} "${state.title}"`);
      for (const line of stageChangeLines(prevStages, state.stages)) out(`${clock()} ${line}`);
      prevStages = state.stages;
      const timedOut = !state.result && (args.once || now() - started >= timeout);
      if (timedOut) state.result = 'waiting';
      writeDeployState(setup.root, state);
      prev = state;
      if (FINAL_RESULTS.includes(state.result) || timedOut) {
        out('');
        for (const line of summaryLines(state, now())) out(line);
        if (timedOut && !args.once) out(`${Math.round(timeout / 60000)}분 동안 끝나지 않아 지켜보기를 멈췄습니다. 다시 확인하려면 같은 명령을 실행하세요.`);
        if (state.result === 'failed') return 1;
        if (state.result === 'waiting') return 3;
        return 0;
      }
    } else if (now() - started >= timeout) {
      out('DGS 배포 지켜보기: 시간 안에 GitHub 상태를 읽지 못해 멈췄습니다.');
      return 3;
    }
    await sleep(interval);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().then((code) => { process.exitCode = code; }, (e) => { process.stdout.write(`DGS 배포 지켜보기 오류: ${e && e.message ? e.message : e}\n`); process.exitCode = 2; });
}
