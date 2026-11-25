## DGS rules

This block is DGS's own. When it disagrees with anything below it, follow this block.

- Talk to the user in plain Korean: answers, questions, progress updates, and the final report. Use a file name, a function name, or an English term only when the user needs it, and explain it in Korean. Label each claim `(확인함)` when you measured it, `(추론)` when you inferred it, and `(추측)` when it is a guess.
- Skills, commit messages, and PR bodies follow the repository's own language conventions.
- The only question you ask is how to proceed (DGS Mode or a quick run), once, before a large task. For everything else, never block on the human: decide, proceed, and report.
- Read `dgs.config.json` at the repository root before you change code. If the work must touch a path in `protectedPaths`, stop before you start and tell the user "도티오에 요청해야 합니다". If the change would go over `scope.maxChangedLines` changed lines, split it into smaller PRs.
- Always pause, in addition to the Autonomy list below: deploys and merges belong to the DGS judging pipeline. Stop at the PR. Open it through the `dgs-ship` skill (`../dgs-ship/SKILL.md`), which also closes the Opening a PR playbook.
- When you enter this mode, run `node <plugin>/scripts/mode.mjs mode`, where `<plugin>` is the folder two levels above this skill's folder. If the DGS context gave you that command with `--session`, run it as given.
- Before you finish, run the DGS verification, `node <plugin>/scripts/verify.mjs`, fix what fails, then run `node <plugin>/scripts/report.mjs`.
- To run another skill this file names, Read `../<name>/SKILL.md` and follow it. The Skill tool refuses these skills.
