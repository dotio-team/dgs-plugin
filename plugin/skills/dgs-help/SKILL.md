---
name: dgs-help
description: Guides users through DGS setup, /dgs:dgs-mode, and picking the skill, playbook, or principle for a task. Type /dgs:dgs-help with a question.
disable-model-invocation: true
---

<!-- 생성됨: plugin/scripts/sync-upstream.mjs 가 vendor/upstream 에서 만든 파일입니다. 직접 수정 금지 -->

# DGS help

Answer the user's question about DGS, hand them a prompt they can send, and link the file the answer came from. For a help question, don't start the work. The user asked how, and a DGS run spends real tokens, so let them send the prompt.

A message that asks for work, such as "use DGS to fix this bug", is not a help question. Read [`dgs-mode`](../dgs-mode/SKILL.md), do the work under it, and mention once that a Custom Mode keeps it on.

This file maps questions to the skills that hold the answers. Those files own the details. Read the file you route to before you quote it, and trust it when it disagrees with this map.

## Find out what they need

Infer the need from the message and the conversation. A named situation, such as "which skill reviews a PR?", goes straight to its section. If the need is still unclear, ask one multiple-choice question with these options, then answer only the section they pick:

- Get set up
- Start a task with `/dgs:dgs-mode`
- Pick a skill for a situation
- Fix a run that went wrong
- Make DGS my own

Check the state that changes the answer, and mention it only when it does:

- No `~/.claude/rules/dgs-models.md` means `/dgs:dgs-setup` hasn't run for this user, so every role uses its default model.
- No `verify-*` skill or other app harness in the project means agents have no scripted way to drive the app. Mention `/dgs:dgs-create-verification-skill` when the question is about proving a change works.
- No formal verification skill in the project means no property is checked past what tests reach. Mention `/dgs:dgs-create-formal-verification-skill` when the question is about a race, an invariant, or another case tests rarely hit. When one exists and the code it covers changed after the commit it records as last in sync, mention `/dgs:dgs-maintain-formal-verification-skill` if the question touches that code.

When the model rule is missing and it matters, ask whether the user wants to pick a model for each role and a reasoning budget now. It matters when the user is new, the question is about setup or cost, or the answer depends on which models run. Ask at most once per chat. If the need is also unclear, ask both questions together. Offer two choices:

- Now: give them `/dgs:dgs-setup` to type, and answer their question too.
- Later: answer their question, and add one line saying every role keeps its default model until they run `/dgs:dgs-setup`.

## Get set up

1. Install with `/add-plugin DGS` in chat, or from Customize in the sidebar.
2. Run [`/dgs:dgs-setup`](../dgs-setup/SKILL.md). It asks for a reasoning budget, maps a model to each role, and writes a rule. The rule applies to new chats. Then it offers once each to generate a verification skill and a formal verification skill for the project, unless the project already has one.
3. Start a real task with `/dgs:dgs-mode`, a goal, and a check that can pass or fail.

Installing changes nothing until the user invokes a skill. Only `/dgs:dgs-setup` loads from the user's words. Offer to word their first prompt with them, per [`references/prompting.md`](references/prompting.md).

If cost is the worry, say where the tokens go and how to spend fewer. DGS spends extra tokens on subagents and review panels. Rerun `/dgs:dgs-setup` and pick a smaller budget or cheaper models. A role set to `auto` or `inherit-parent` runs on the chat's model, which saves tokens when the chat runs on Auto or a cheaper model. A shorter panel list runs fewer subagents, one for each entry. Save `/dgs:dgs-mode` for work that needs rigor.

DGS is a Claude Code plugin. Each command takes a `dgs:` prefix, such as `/dgs:dgs-mode`.

Other tools can read the skills, because they use the Agent Skills format. But most workflow skills, including `/dgs:dgs-mode`, `/dgs:dgs-how`, and `/dgs:dgs-teach`, spawn Claude Code subagents, some with per-role models, so those parts may not work there.

## Start a task with `/dgs:dgs-mode`

`/dgs:dgs-mode` matches the task to a playbook, copies the playbook's steps into the todo list, and runs the other skills as the steps need them. A good prompt states the goal and how to tell it's done. It doesn't list skills, because a hand-written sequence tends to drop or reorder steps the playbook would keep. Read [`references/prompting.md`](references/prompting.md) before you help word one.

Whether `/dgs:dgs-mode` stays on depends on how the user starts it:

- Enter on `/dgs:dgs-mode` attaches the skill to one message. It fades as the chat moves on.
- Option+Enter on Mac or Alt+Enter on Windows, or Use as Mode from the skill entry, makes it a Custom Mode. It stays in context every turn until the user exits the mode, and it stays out of casual turns.

Mid-chat, "new task" makes the mode match a fresh playbook. `/dgs:dgs-mode` already uses `dgs-agent` for the subagents its playbook steps spawn. To get the same style from a subagent of your own, spawn it with `subagent_type: "dgs:dgs-agent"`.

## Pick a skill

The default answer is `/dgs:dgs-mode`, which runs most of the others when its steps need them. Name a skill directly when the user wants more or less of something than the playbook gives. Read the skill before you recommend it, and give one example prompt.

| The user wants to | Skill |
|---|---|
| Do any non-trivial task with rigor | [`/dgs:dgs-mode`](../dgs-mode/SKILL.md) |
| Check that the agent understood their goal and the problem before it starts | [`/dgs:dgs-in-your-own-words`](../dgs-in-your-own-words/SKILL.md) |
| Get a prompt rewritten deeper, not bigger, before sending it: what a top professional would add, their raw material and methods, and an outside check. It returns the prompt and doesn't do the task | [`/dgs:dgs-sharpen`](../dgs-sharpen/SKILL.md) |
| Learn the expert words for what they're building, including words borrowed from neighboring fields, with every cited source checked, and get their description rewritten with them | [`/dgs:dgs-reframe`](../dgs-reframe/SKILL.md) |
| Know how code works now, or where new code should live | [`/dgs:dgs-how`](../dgs-how/SKILL.md) |
| Know why code is shaped this way, or where a number came from | [`/dgs:dgs-why`](../dgs-why/SKILL.md) |
| Understand a change or subsystem, explained plainly | [`/dgs:dgs-teach`](../dgs-teach/SKILL.md) |
| Catch up on their own recent work on a topic | [`/dgs:dgs-recall`](../dgs-recall/SKILL.md) |
| Catch up on what changed in this chat since their last message, in plain words and small visuals, with every item waiting on them listed and decidable from the reply alone | [`/dgs:dgs-ketchup`](../dgs-ketchup/SKILL.md) |
| Catch up like `/dgs:dgs-ketchup`, in a short subtitled video of slides, with the waiting calls as text under it | [`/dgs:dgs-ketchup-video`](../dgs-ketchup-video/SKILL.md) |
| Know what a small diff could break outside itself | [`/dgs:dgs-blast-radius`](../dgs-blast-radius/SKILL.md) |
| Settle types and module shape before code that crosses a function boundary | [`/dgs:dgs-architect`](../dgs-architect/SKILL.md) |
| Get several attempts at one brief, merged into the best one | [`/dgs:dgs-arena`](../dgs-arena/SKILL.md) |
| Run parallel checks over slices, or race workers, as cloud agents | [`/dgs:dgs-swarm`](../dgs-swarm/SKILL.md) |
| Have different models review a diff and try to break it | [`/dgs:dgs-interrogate`](../dgs-interrogate/SKILL.md) |
| Fix a bug test-first when a cheap local test exists | [`/dgs:dgs-tdd`](../dgs-tdd/SKILL.md) |
| Apply TypeScript rules to `.ts` or `.tsx` work | [`/dgs:dgs-typescript-best-practices`](../dgs-typescript-best-practices/SKILL.md) |
| Strip comments before review, using a reviewer that didn't write them | [`/dgs:dgs-no-comments`](../dgs-no-comments/SKILL.md) |
| Clean AI tells out of prose | [`/dgs:dgs-unslop`](../dgs-unslop/SKILL.md) |
| Write docs, an RFC, a README, a PR description, or a commit message to a standard | [`/dgs:dgs-technical-writing`](../dgs-technical-writing/SKILL.md) |
| Hear the last reply again in plain words | [`/dgs:dgs-bro`](../dgs-bro/SKILL.md) |
| Give agents a scripted way to drive the app and prove behavior | [`/dgs:dgs-create-verification-skill`](../dgs-create-verification-skill/SKILL.md) |
| Bring a verification skill and its feature map back in line with the app | [`/dgs:dgs-maintain-verification-skill`](../dgs-maintain-verification-skill/SKILL.md) |
| Formally verify a race, invariant, or other property that tests rarely reach | [`/dgs:dgs-create-formal-verification-skill`](../dgs-create-formal-verification-skill/SKILL.md) |
| Bring a formal verification back in line after the code it covers changed, and learn whether a failure is drift or a bug | [`/dgs:dgs-maintain-formal-verification-skill`](../dgs-maintain-formal-verification-skill/SKILL.md) |
| Show a TLA+ model or a Lean 4 proof as Mermaid charts, with the shortest path to each rule break or unproven gap | [`/dgs:dgs-statechart`](../dgs-statechart/SKILL.md) |
| Vet a performance number before reporting or acting on it | [`/dgs:dgs-benchmark-checklist`](../dgs-benchmark-checklist/SKILL.md) |
| Run a large or cross-cutting change, or one to review after stepping away | [`/dgs:dgs-figure-it-out`](../dgs-figure-it-out/SKILL.md) |
| Keep a decision log during a run, and review it afterward | [`/dgs:dgs-show-me-your-work`](../dgs-show-me-your-work/SKILL.md) |
| Pick a model for each role and a reasoning budget | [`/dgs:dgs-setup`](../dgs-setup/SKILL.md) |
| Turn what a finished task taught into skill edits | [`/dgs:dgs-reflect`](../dgs-reflect/SKILL.md) |
| Stop agents from repeating the same mistakes in this repo | [`/dgs:dgs-correct`](../dgs-correct/SKILL.md) |
| Audit agent-facing prose, replace enforceable rules with code and checks, and prune the rest by blinded ablation | [`/dgs:dgs-no-prose`](../dgs-no-prose/SKILL.md) |
| Find their way around DGS | `/dgs:dgs-help` |

If a skill directory next to this one is missing from the table, read its frontmatter and route by its description. The `dgs-principle-*` directories are covered under principles below.

Close calls:

- `/dgs:dgs-how` explains what the code does. `/dgs:dgs-why` explains the reasons. `/dgs:dgs-teach` runs one or both and explains the result plainly.
- `/dgs:dgs-arena` gives every worker the same brief and merges the best parts. `/dgs:dgs-swarm` splits work into slices or a race and returns one report.
- `/dgs:dgs-interrogate` reviews the diff. `/dgs:dgs-blast-radius` looks for breakage outside the diff and proves the one fact that makes the change safe.
- `/dgs:dgs-recall` rebuilds context across recent chats. `/dgs:dgs-ketchup` covers only this chat since the user's last message. Resuming one specific chat or branch is the Session pickup playbook.
- `/dgs:dgs-figure-it-out` designs one rigorous run. The Autonomous run playbook drives one task to a finish condition.
- `/dgs:dgs-correct` starts from recurring agent mistakes and encodes fixes. `/dgs:dgs-no-prose` audits existing docs, rules, and skills top-down and deletes prose that fails blinded ablation.

Not in dgs:

- Driving the real app maps to the project verification skill that `/dgs:dgs-create-verification-skill` writes.
- DGS has no `/orchestrate` skill. If the slash menu shows `/orchestrate`, another plugin provides it.

## Playbooks and principles

Playbooks are step lists inside `/dgs:dgs-mode`, not skills, so they have no slash command. Inside `/dgs:dgs-mode`, describing the task picks one, and these phrases name one directly:

- "babysit this pr" or "check on pr 123" runs Babysit. It drives the PR to merge-ready and stops there. It doesn't merge unless the user asks to merge, land, or ship.
- "land the stack" runs Shipping.
- "take over this branch" runs Session pickup.
- "pause safely" runs Pause safely.
- "full autopilot on this queue" runs Autopilot-full. "autopilot, don't merge" runs Autopilot-stack.
- "run the eval playbook" runs Eval.

Without `/dgs:dgs-mode`, a phrase such as "babysit this pr" can start a different skill for the same job instead. The Playbooks section of [`dgs-mode`](../dgs-mode/SKILL.md) lists every playbook.

DGS has no planning skill. For work that spans phases or stacked PRs, asking `/dgs:dgs-mode` for a plan runs the [Multi-phase plan playbook](../dgs-mode/playbooks/multi-phase-plan.md), which writes the plan and doesn't implement it. For a design question, the Prototype playbook or `/dgs:dgs-architect` settles it in code first.

Principles are one-rule skills that `/dgs:dgs-mode` reads and cites in its replies. The user rarely invokes one. They steer with the names instead, as in "apply prove it works. show me the real output." Typing `/dgs:dgs-principle-<name>` still loads one on demand.

## Fix a run that went wrong

| Symptom | Fix |
|---|---|
| The mode stopped applying after a few turns | It was started with Enter. Start it as a Custom Mode, or start each task with `/dgs:dgs-mode`. |
| A question got treated as the next step of the last task | Say "new task", or say the turn doesn't need the mode. |
| A new model choice had no effect | The rule from `/dgs:dgs-setup` applies to new chats. Start one. |
| Runs cost more than expected | See the cost paragraph under Get set up. |
| A skill didn't load on its own | Only `/dgs:dgs-setup` loads from the user's words. The others load when the user types them or when `/dgs:dgs-mode` runs them, and it doesn't run every skill. |
| Parallel agents overwrote each other | Give each agent its own worktree, or run them as cloud agents, which each get their own machine. |
| The reply claims success from a green build | Ask for the real command, flow, stored value, or profile. That's the prove-it-works principle. |

For a run that drifts, [`references/prompting.md`](references/prompting.md) has one-line steers.

## Make DGS my own

- [`/dgs:dgs-reflect`](../dgs-reflect/SKILL.md) after a session turns its lessons into skill edits the user approves.
- `/dgs:dgs-mode write a skill for <workflow>` runs the authoring playbook. The eval playbook tests a skill change blind.
- Fix a misbehaving skill in its own PR, not inside the feature work where it went wrong.


## Reply

Lead with the answer. Give at most one example prompt in a code block, adapted from [`references/recipes.md`](references/recipes.md) when one fits, then the link to that file. Keep it short unless the user asked for the whole map.
