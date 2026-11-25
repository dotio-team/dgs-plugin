## DGS rules

This block is DGS's own. When it disagrees with anything below it, follow this block.

- This skill is for Dotio engineers. `dgs.config.json` and `customers/<customer>/` are protected paths, so a customer-side agent never runs it. When a customer-side agent finds that verification is missing, it tells the user "도티오에 요청해야 합니다" and stops there.
- In a DGS repository, the generated verification also feeds `dgs.config.json` under `verify`, which `verify.mjs` and the DGS judging pipeline both run:
  - `verify.commands[]`: `id`, `label` (Korean, shown as is in the report the user reads), `run`, and `when` (globs of changed paths that trigger the check). Keep `when` narrow.
  - `verify.e2e`: `run`, `resultsDir` (where failure videos and screenshots land), and `when`. Make sure the test runner keeps videos and screenshots in `resultsDir`, since the report's GIF comes from there.
  - Fill `protectedPaths`, `testFileGlobs`, `baseBranch`, and `scope.maxChangedLines` from the real repository, never by guess. A local run should finish within five minutes.
  - Leave out checks that cannot run locally (Docker-only integration tests, OS-specific screenshot baselines) and write the reason down, so they show up in `notChecked`.
- Keep the feature map in `customers/<customer>/features/` in the DGS repository, in the shape this skill describes.
- Prove the setup with `node <plugin>/scripts/verify.mjs`, where `<plugin>` is the folder two levels above this skill's folder. Check that `.dgs/runs/<runId>/run.json` lists the intended checks, break one mapped feature on purpose to see the e2e check fail and leave media, then revert it and see it pass.
