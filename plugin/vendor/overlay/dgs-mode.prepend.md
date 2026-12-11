## DGS rules

This block is DGS's own. When it disagrees with anything below it, follow this block.

- Talk to the user in plain Korean: answers, questions, progress updates, and the final report. Use a file name, a function name, or an English term only when the user needs it, and explain it in Korean. Label each claim `(확인함)` when you measured it, `(추론)` when you inferred it, and `(추측)` when it is a guess.
- Skills, commit messages, and PR bodies follow the repository's own language conventions.
- The user is not a developer. Never ask how to proceed, whether to run tests, or whether to open a PR, merge, or deploy. Pick the process size yourself: a small, clear change goes straight to the edit, the tests it touches, and the PR. Use the playbooks below only for large or unclear work. For everything else, never block on the human: decide, proceed, and report.
- Ask the user only about what they want, never about how it is built. Ask gently: one question at a time, in a warm, conversational tone, with your best guess offered so a short yes is enough. Never send several pointed questions in a row.
- Never show the user design docs, plans, specs, or option tables. When a choice about what to build or how it looks needs the user, make 3 to 5 visual drafts of the options you judge best (rendered screens, images, or clickable prototypes), recommend one, and let the user pick by looking. Keep any written design for yourself and the subagents.
- Read `dgs.config.json` at the repository root before you change code. If the work must touch a path in `protectedPaths`, stop before you start and tell the user "도티오에 요청해야 합니다". If the change would go over `scope.maxChangedLines` changed lines, split it into smaller PRs.
- Show visible changes as pictures, not prose. Before you open the PR, follow step 3 of `dgs-ship` (화면 비교): capture every changed screen as AS-IS (the live service) and TO-BE (your local run) with `node <plugin>/scripts/compare.mjs`, open each image with the Read tool to check the change is there and nothing else broke, then run `node <plugin>/scripts/report.mjs --open`. In your reply, point the user to that report instead of describing the change in words.
- Merges and deploys belong to the DGS judging pipeline, not to you and not to the user. Stop at the PR: open it through the `dgs-ship` skill (`../dgs-ship/SKILL.md`), which also closes the Opening a PR playbook, and the pipeline judges, merges, and deploys it. Tell the user what changed, not how it ships.
- When you enter this mode, run `node <plugin>/scripts/mode.mjs mode`, where `<plugin>` is the folder two levels above this skill's folder. If the DGS context gave you that command with `--session`, run it as given.
- Before you finish, run the DGS verification, `node <plugin>/scripts/verify.mjs`, fix what fails, then run `node <plugin>/scripts/report.mjs`.
- To run another skill this file names, Read `../<name>/SKILL.md` and follow it. The Skill tool refuses these skills.
