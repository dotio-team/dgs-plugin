---
name: dgs-architect
description: "Sketch types, signatures, and module structure before code, then stay in the loop while implementation fills in. Use for /dgs:dgs-architect, 'architect this', 'design this', or non-trivial work where jumping to code would lock in the wrong shape."
disable-model-invocation: true
---

<!-- 생성됨: plugin/scripts/sync-upstream.mjs 가 vendor/upstream 에서 만든 파일입니다. 직접 수정 금지 -->

# Architect

To run another skill this file names, Read its `SKILL.md` in the sibling folder (`../<name>/SKILL.md`) and follow it. The Skill tool refuses these skills.

Before writing code, trace every system the change touches, then sketch two different shapes for it (types, signatures, module boundaries) and pick the one where each piece of state has one owner, each task has one way to do it, and callers need to know least. Redesign instead of patching if workarounds repeat.

For a large or contested design, run the **dgs-arena** skill instead of sketching alone.
