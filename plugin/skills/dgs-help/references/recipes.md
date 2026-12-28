<!-- 생성됨: plugin/scripts/sync-upstream.mjs 가 vendor/upstream 에서 만든 파일입니다. 직접 수정 금지 -->

# Prompts worth copying

Swap in the real paths, skills, and done checks. Informal wording works.

## Understand

- `/dgs:dgs-mode read <thread>. restate the underlying issue in your own words, in plain english.`
- `/dgs:dgs-in-your-own-words <long or messy ask>`
- `/dgs:dgs-sharpen <the prompt you're about to send>`
- `/dgs:dgs-reframe <what you're building, in your own words>`
- `/dgs:dgs-mode investigate why <symptom>. give me what we know, what data you used, and your best hypotheses. don't change any code yet.`
- `use /dgs:dgs-how to understand <subsystem>. then use /dgs:dgs-why to find out why it broke recently.`
- `/dgs:dgs-recall my work on <topic> from last week, then read <issue>.`
- `/dgs:dgs-teach me why you implemented it this way and not <other way>. what did you trade off?`
- `/dgs:dgs-mode take over this branch. read the decision log, find what's done, and continue. don't redo finished work.`

## Build

- Bug: `/dgs:dgs-mode <symptom>. repro first, then fix and verify.`
- Bug in an app: `/dgs:dgs-mode repro this with /verify-<app>. if it repros on main, fix it and show me a video as proof.`
- Bug with a cheap test: `/dgs:dgs-mode repro <bug> first. if there's a cheap test path, /dgs:dgs-tdd it. then fix and rerun.`
- Feature: `/dgs:dgs-mode add <behavior>. <current output> stays byte-identical. verify both.`
- Refactor: `/dgs:dgs-mode move <code> into one module, zero behavior change. record the current output first and prove it's unchanged after.`
- Perf: `/dgs:dgs-mode <operation> takes <time> on <fixture>. trace it, fix the measured cause, show me before and after.`

## Design and plan

- `/dgs:dgs-mode prototype a few options for <feature>. take screenshots or videos for me to compare.`
- `/dgs:dgs-mode we need <feature>. /dgs:dgs-architect it first, and answer open questions with prototypes. let me review before proceeding.`
- `/dgs:dgs-mode write a tutorial for how i would use <new package> first. then /dgs:dgs-teach me why it beats the current one.`
- `ask /dgs:dgs-arena for a second opinion on this thread and our approach.`
- `/dgs:dgs-mode turn this design into a plan. small verifiable PRs, each with its own verification steps.`
- `/dgs:dgs-mode plan the migration of <library> to <target>. small verifiable PRs. the result must match the original exactly, bugs included.`

## Review and ship

- `/dgs:dgs-interrogate the whole branch, but skeptically. don't change anything yet. no nitpicks unless it's a real bug or regression.` Read the Dropped list too.
- `/dgs:dgs-no-prose <dir or repo>` audits agent-facing markdown, encodes enforceable rules in code and lints, and prunes the rest by blinded ablation.
- `/dgs:dgs-create-formal-verification-skill prove <property> holds in <module>, even when <steps> interleave or retry.` After merges or refactors in that code: `/dgs:dgs-maintain-formal-verification-skill`.
- `/dgs:dgs-swarm check every package under <dir> against its check script. one worker per package. one report.`
- `/dgs:dgs-mode open the pr. small ordered commits, evidence in the description.`
- `/dgs:dgs-mode babysit this pr. get it green.` For status only: `/dgs:dgs-mode check on pr <number>. anything outstanding?`
- `/dgs:dgs-mode land the stack.`

## Away and back

- `/dgs:dgs-mode im going to bed. <goal> in a fresh worktree off <base>. done means <checks>. keep a decision log. don't ask me before committing. /loop until done. if you're truly stuck after a few hours, stop and write up why.`
- `/dgs:dgs-show-me-your-work catch me up on what you did last night.` Read its Attention section first.
- `/dgs:dgs-ketchup` catches you up on this chat since your last message and lists every call that waits on you.
- `/dgs:dgs-mode full autopilot on this queue. each item is independent.`
- `/dgs:dgs-mode autopilot these changes, but don't merge. i'll land them.`
- `/dgs:dgs-reflect capture what we learned so the next run doesn't repeat it.` Approve only edits that change a future decision.
- `/dgs:dgs-bro` restates the last reply in plain words.
