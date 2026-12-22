# DGS Claude Code 플러그인 (`dgs`)

비개발자 사용자가 슬래시 명령을 하나도 몰라도 DGS 규칙과 작업 순서가 붙도록, 모든 동작을 훅으로 건다. 고객 저장소 루트에 `dgs.config.json`이 없으면 어떤 훅도 아무것도 하지 않는다.

설계 근거: `docs/design/2026-11-18-dgs-pilot-design.md` 5-1절, 폴더 사이 약속: `docs/design/interfaces.md`.

## 구성

| 파일 | 하는 일 |
|---|---|
| `.claude-plugin/plugin.json` | 플러그인 이름 `dgs`, 버전 0.1.0 |
| `hooks/hooks.json` | 아래 네 훅을 등록 |
| `hooks/session-start.mjs` | 세션이 열릴 때(startup, resume, clear, compact) DGS 기본 규칙과 `skills/*/SKILL.md`의 이름·설명 목록을 에이전트 맥락에 넣는다. `disable-model-invocation: true` 스킬(원문에서 생성한 스킬)은 목록에서 뺀다. `.dgs/rework/`에 마지막 검증보다 새 거절 사유가 있으면 재작업부터 하라고 알린다 |
| `hooks/user-prompt-submit.mjs` | 요청마다 "큰 작업인지" 판단 기준을 넣고, 사용자에게 묻지 말고 에이전트가 직접 DGS Mode나 바로 진행을 정해 기록하게 한다. 입력이 `/dgs:dgs-mode`로 시작하면 이 세션을 DGS Mode로 기록한다 |
| `hooks/post-tool-use.mjs` | `Read`가 `skills/dgs-mode/SKILL.md`를 열면 DGS Mode로 기록한다. `Edit`, `Write`, `MultiEdit`, `NotebookEdit` 뒤에는 변경 크기를 세어 기준을 처음 넘으면 묻지 말고 DGS Mode로 바꾸게 한다 |
| `hooks/stop.mjs` | 크기 기준을 넘었는데 진행 방식 기록이 없으면 한 번 막고 DGS Mode로 점검하게 한다. 그다음 기존대로 마지막으로 통과한 검증 이후 작업 트리가 바뀌었으면 종료를 막고 검증, 수정, 보고서 재생성을 지시한다 |
| `scripts/verify.mjs` | `dgs.config.json`의 검사를 돌리고 `.dgs/runs/<runId>/run.json`을 쓴다 |
| `scripts/rework.mjs` | 현재 브랜치 PR의 최신 `dgs-verdict` 블록을 읽어 `.dgs/rework/round-<n>.json`에 저장하고 사유를 보여 준다 |
| `scripts/compare.mjs` | 화면 비교(AS-IS / TO-BE). 바뀐 화면을 지금 서비스와 로컬에서 같은 크기로 찍어 `.dgs/compare/<브랜치>/`에 모은다. 스크롤해야 불러오는 구역까지 내린 뒤 찍고, `--selector`로 바뀐 영역만, `--mobile`로 휴대폰 크기로 찍는다. 로그인 화면은 `add`로 직접 찍은 이미지를 등록하고, 견적서 같은 PDF는 `add`에 PDF를 주면 쪽을 이미지로 바꿔(poppler `pdftoppm`, 없으면 macOS `sips`) 맨 앞에 전체 폭으로 보여 준다. `report.mjs`가 보고서 맨 앞에 나란히 보여 주며, 검증 기록이 없어도 화면 비교만으로 보고서를 만든다. `index.html`은 이미지를 data URI로 넣은 한 파일이고, 같은 내용의 `report.pdf`(A4, 고객 저장소의 playwright로 인쇄)도 만든다 |
| `scripts/mode.mjs` | 진행 방식 선택을 기록한다: `node mode.mjs mode|fast [--session <id>]` |
| `scripts/statusline.mjs` | 상태 표시줄: 평소 한 줄 `DOTIO ON [· DGS Mode] · <브랜치> · 검증 상태`. 배포를 지켜보는 중이면 진행 막대, 검증 완료 뒤 10분은 DGS 로고와 완료 줄 |
| `scripts/sync-upstream.mjs` | 원문 사본(`vendor/upstream/`)에서 `skills/`, `agents/`의 생성물을 만들고 검사한다 |
| `scripts/deploy-watch.mjs` | PR 하나가 판정, 병합, dev 배포, 배포 검증을 거치는 것을 지켜보며 `.dgs/deploy.json`을 쓴다 |
| `scripts/lib/deploy.mjs` | 배포 단계 모델(`deriveStages`)과 GitHub 조회(`gatherSnapshot`), `.dgs/deploy.json` 읽고 쓰기 |
| `scripts/lib/deploy-status.mjs` | 상태 표시줄용 배포 줄(`deployStatusLines`) |
| `scripts/lib/brand.mjs` | 배너, `◆ DOTIO` 접두사, 색. `NO_COLOR`와 비 TTY에서는 색 없음, `FORCE_COLOR`로 강제 |
| `scripts/lib/repo.mjs` | git, 설정, `.dgs/` 상태 읽기 공용 함수, 세션별 모드 상태(`markMode`, `sessionMode`) |
| `scripts/lib/size.mjs` | 기준 브랜치 대비 변경 크기(`changeSize`)와 기준값 |
| `scripts/lib/upstream.mjs` | 이름 변환, 줄 패치, 금지어와 링크 검사 |
| `scripts/lib/glob.mjs` | `**`, `*`, `?`만 지원하는 작은 glob |
| `scripts/lib/playwright.mjs` | Playwright 결과 해석 |
| `vendor/` | 원문 사본, 변환 규칙(`rename-map.json`), 줄 패치(`patches/`), 덧붙임(`overlay/`), 생성물 목록(`generated.json`) |

`scripts/report.mjs`는 다른 작업자가 맡는다. 손으로 쓴 스킬은 `dgs-ship`, `dgs-rework` 두 개이고, 나머지 스킬과 에이전트는 생성물이다(아래 "DGS Mode와 생성 스킬").

## 훅 동작 자세히

### 세션 시작
- 출력: `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"..."}}`
- 스킬 목록은 실행할 때마다 `skills/*/SKILL.md` 앞머리(`name`, `description`)에서 읽는다. 폴더가 비어 있으면 목록을 생략한다.
- 밀린 거절 사유 판단: 가장 높은 회차의 `round-<n>.json`이 `rejected`이고, 그 `headSha`가 현재 HEAD의 조상이며, `receivedAt`이 현재 브랜치 마지막 검증의 `finishedAt`보다 늦을 때.

### 요청마다 진행 방식 판단
- 빈 입력, `/`로 시작하는 다른 명령, 이미 DGS Mode인 세션은 아무것도 넣지 않는다.
- 그 밖에는 판단 기준(파일 2개 이상, 데이터 구조·API 변경, 원인 모르는 버그, 계산·결제·예약·권한, 새 화면·흐름, 모호한 요청), 기록 명령(`mode.mjs ... --session <세션 id>`), `dgs-mode` SKILL.md 경로를 넣는다. 진행 방식은 사용자에게 묻지 않는다. 사용자는 개발자가 아니므로 에이전트가 정한다(2026-12-11 도티오 결정).

### 변경 크기 감시
- 기준: 파일 3개 이상 또는 바뀐 줄 80줄 이상. `dgs.config.json`의 `mode.escalate.files`, `mode.escalate.lines`로 바꾼다.
- 셈: 기준 브랜치(없으면 `origin/<base>`)와 HEAD의 merge-base 대비 `git diff --numstat`의 더한 줄과 지운 줄, 추적 안 된 파일의 줄 수. `.dgs/`, 잠금 파일, 바이너리는 뺀다. 기준 브랜치를 못 찾으면 커밋 안 된 변경만 센다.
- DGS Mode가 아닌 세션에서 기준을 처음 넘으면 한 번만 DGS Mode로 바꾸게 한다("바로 진행"을 기록했어도 한 번).
- 서브에이전트 안의 도구 호출(훅 입력에 `agent_id`가 있음)은 기록하지 않는다.
- 세션 상태는 `.dgs/state.json`의 `modeSessions.<session_id>`에 `choice`, `active`, `escalated`, `stopAsked`, `at`으로 남는다. 24시간 지난 항목은 쓸 때 지운다. 쓰기는 임시 파일 + rename.

### 종료
- 먼저: 크기 기준을 넘었고 이 세션에 진행 방식 기록이 없으면 "규모가 큰 작업인데 진행 방식을 정하지 않았습니다"로 한 번 막고 DGS Mode로 점검하게 한다("바로 진행"을 기록했으면 막지 않음).
- 허용: 설정 없음, git 저장소 아님, `stop_hook_active`가 true, 기준 브랜치 대비 바뀐 파일 없음, 지금 상태(HEAD, `git diff HEAD`, 추적 안 된 파일 내용의 해시)가 이미 통과한 검증과 같음, 같은 상태로 이미 한 번 막았음.
- 그 밖에는 `{"decision":"block","reason":"..."}`로 막는다. 한 상태는 한 번만 막으므로 끝없이 막지 않는다.
- 상태 해시와 마지막 결과는 `.dgs/state.json`에 둔다(`runs/` 회차 폴더에는 `run.json`과 `media/`만 둔다는 약속을 지키기 위해 따로 둠).

## verify.mjs

```
node "<플러그인 경로>/scripts/verify.mjs" [--cwd <저장소 경로>]
```

- 바뀐 파일: `baseBranch`(없으면 `origin/<baseBranch>`)와 HEAD의 merge-base 대비 작업 트리 변경 + 추적 안 된 파일. `.dgs/`는 뺀다. 기준 브랜치를 못 찾으면 커밋 안 된 변경만 보고 `notChecked`에 적는다.
- `verify.commands`의 각 항목과 `verify.e2e`를 차례로 돌린다. `when`이 있으면 바뀐 파일이 하나라도 맞을 때만 돌리고, 아니면 `skipped`로 남긴다.
- 돌리지 못한 경우는 `skipped`와 함께 `notChecked`에 사유를 적는다: `run` 없음, 첫 단어 도구가 PATH에 없음, 명령에 `docker`가 있는데 `docker info` 실패, 실행 결과가 종료 코드 127이거나 Docker 데몬 연결 오류.
- 항목별 선택 필드: `timeoutSec`(기본 1800, 지나면 명령이 띄운 서버까지 모두 끄고 실패로 끝냄). e2e 전용 선택 필드: `jsonReport`.
- 종료 코드: 0 통과, 1 실패, 2 실행 불가(설정 없음, git 아님, 설정 JSON 오류).

### Playwright 결과 읽기 (가정)
1. `e2e.jsonReport` 경로의 파일이 있고 이번 실행 중에 갱신되었으면 Playwright JSON 리포터 형식으로 읽는다. `status`가 `unexpected`인 테스트가 실패, `flaky`는 통과로 센다. `testId`는 `파일이름 > describe > 테스트 제목`(프로젝트가 있으면 ` [프로젝트]`). 마지막 시도의 첨부 중 `video/*`와 `image/*`를 쓴다.
2. 없으면 `e2e.resultsDir` 아래 테스트별 폴더를 훑는다. `test-failed-*.png`나 `error-context.md`가 있는 폴더를 실패로 보고, `-retryN` 폴더는 같은 테스트의 마지막 시도로 묶는다. 이때 `testId`는 폴더 이름이다(Playwright가 만든 이름이라 회차 사이에 같게 유지된다고 가정). 영상만 있는 폴더는 실패로 보지 않는다.
3. 실패 영상과 스크린샷은 `.dgs/runs/<runId>/media/`로 복사하고 `run.json`에는 저장소 기준 상대 경로를 적는다.

단위 테스트 같은 일반 명령은 테스트별 결과를 알 수 없으므로 실패 시 검사 id를 `testId`로 하는 항목 하나에 출력 끝부분을 담는다. 건수는 vitest, jest, Playwright 출력 형식에서 읽고, 못 읽으면 "통과" 또는 "실패(종료 코드 n)".

## rework.mjs

```
node "<플러그인 경로>/scripts/rework.mjs" [--json <gh pr view 출력 파일>]
```

- `gh pr view --json comments,number`로 댓글을 읽고, 댓글 시간순으로 마지막 `<!-- dgs-verdict ... -->` 블록을 쓴다. 한 댓글 안에 여러 블록이면 뒤의 것.
- 마지막 블록이 깨진 JSON이면 예전 회차로 돌아가지 않고 오류로 끝낸다(종료 코드 1).
- `rejected`일 때만 `round-<n>.json`을 쓴다. `n`은 블록의 `round`, 없으면 기존 최대 회차 + 1.
- `--json`은 시험용이다.
- 댓글 작성자는 확인하지 않는다. 판정의 근거는 파이프라인이므로 여기서는 안내용으로만 쓴다.

## deploy-watch.mjs

```
node "<플러그인 경로>/scripts/deploy-watch.mjs" [--pr N] [--interval 10] [--once] [--timeout 3600] [--config <dgs.config.json>]
```

- Claude 가 PR 을 연 뒤 백그라운드로 실행한다. 끝나면 마지막 줄들이 사용자에게 전할 한국어 요약이다.
- PR 번호가 없으면 현재 브랜치의 열린 PR, 없으면 가장 최근 PR. 저장소는 `dgs.config.json`의 `repo`.
- 단계 네 개와 판단 기준
  - 판정: 체크 `DGS 판정`. 없으면 PR 의 다른 체크와 커밋 상태. 하나도 없이 병합됐으면 건너뜀.
  - 병합: PR 이 병합됐는지. 병합 없이 닫히면 실패.
  - dev 배포: `deploy.branch`가 병합 커밋을 포함하는지 비교 API 로 본 뒤, `deploy.workflows`의 push 실행 중 병합 커밋 또는 그 후손을 대상으로 한 가장 이른 실행. 병합 커밋이 아직 배포 브랜치에 없으면 실패가 아니라 "<배포 브랜치> 반영 대기". 배포 브랜치에 들어간 지 5분이 지나도 실행이 하나도 없으면 "배포할 변경 없음"(경로 조건 때문에 안 도는 경우). 일부 작업만 돌았으면 나머지는 바뀐 것이 없어 돌지 않은 것으로 적는다.
  - 배포 검증: 그 실행이 모두 성공하고, `deploy.healthUrls`가 있으면 모두 2xx. 주소가 배포 끝나고 5분 넘게 2xx 가 아니면 실패.
- 종료 코드: 0 검증 완료(또는 배포할 변경 없음), 1 실패, 2 사용법이나 조회 오류, 3 시간 초과(`--once`에서 아직 진행 중이어도 3).
- GitHub CLI 는 `DGS_GH`, `/opt/homebrew/bin/gh`, `/usr/local/bin/gh`, `gh` 순서로 찾는다. 읽기만 한다.
- `dgs.config.json`의 `deploy` 블록은 필수이고 기본값이 없다. 예: `{ "branch": "main", "workflows": ["deploy.yml"], "healthUrls": [] }`. `branch`와 `workflows`가 없으면 종료 코드 2로 끝나며 도티오가 고객사 설정에 `deploy` 블록을 추가하라고 알린다. 이때 `.dgs/deploy.json`을 쓰지 않으므로 상태 표시줄에도 배포 줄이 나오지 않는다. `healthUrls`는 없으면 빈 목록으로 본다.

## 상태 표시줄 설정

플러그인 매니페스트 필드에는 상태 표시줄 항목이 없으므로 settings의 `statusLine`으로 건다. Claude Code는 이 명령에 세션 정보 JSON을 stdin으로 주고(`workspace.current_dir` 사용), stdout에 출력한 내용을 보여 준다. 갱신은 대화 이벤트마다(300ms 묶음) 일어난다. ANSI 색을 쓸 수 있다. 설정의 `command`에서는 `${CLAUDE_PLUGIN_ROOT}`가 풀리지 않으므로 설치된 플러그인의 절대 경로를 넣는다.

PC마다 경로가 다르므로 고객 저장소의 `.claude/settings.local.json`(git에 안 올라감) 또는 `~/.claude/settings.json`에 넣는다.

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/절대/경로/plugin/scripts/statusline.mjs\"",
    "padding": 0
  }
}
```

- 플러그인을 업데이트하면 설치 경로(버전 폴더)가 바뀌므로 `dgs install`이 경로를 다시 써야 한다. `statusline.mjs`는 `scripts/lib/`를 불러오므로 파일 하나만 복사해서는 동작하지 않는다.
- DGS 저장소가 아니면 아무것도 출력하지 않는다.

## 로컬에서 시험하기

```bash
cd plugin && node --test           # 단위·통합 테스트
claude plugin validate ./plugin    # 매니페스트 검사

# 한 세션만 플러그인을 붙여 실행 (설치 없이)
cd <dgs.config.json 이 있는 고객 저장소>
claude --plugin-dir /절대/경로/DOTIO_DGS/plugin
```

세션 안에서 확인할 것:
1. 첫 응답 전에 DGS 규칙이 들어갔는지: `claude --debug` 로그에서 SessionStart 훅 출력 확인.
2. "결제 금액 계산이 이상해요"라고 보내면 에이전트가 묻지 않고 큰 작업으로 판단해 DGS Mode를 기록하고 `skills/dgs-mode/SKILL.md`를 읽는다. 상태 표시줄에 `DGS Mode`가 붙는다.
3. 파일을 바꾸게 한 뒤 끝내려 하면 종료 훅이 막고 `verify.mjs`를 돌리게 한다.

훅만 따로 시험하려면 stdin에 JSON을 넣는다.

```bash
echo '{"cwd":"'$PWD'","session_id":"s1","prompt":"예약 기능 추가해줘"}' | node plugin/hooks/user-prompt-submit.mjs
echo '{"cwd":"'$PWD'","stop_hook_active":false}' | node plugin/hooks/stop.mjs
echo '{"workspace":{"current_dir":"'$PWD'"}}' | node plugin/scripts/statusline.mjs
```

## DGS Mode와 생성 스킬

`skills/dgs-mode`(작업 유형별 플레이북 라우터)와 원칙, 작업 스킬, `agents/`는 원문 사본에서 생성한다. 손으로 고치지 않는다.

```bash
node plugin/scripts/sync-upstream.mjs                      # vendor/upstream 에서 다시 생성
node plugin/scripts/sync-upstream.mjs --check              # 금지어, 깨진 링크, 최신 아님, 맞지 않는 패치 검사(실패 시 종료 코드 1)
node plugin/scripts/sync-upstream.mjs --from <새 원본 폴더>  # 원본을 덮어쓰고 바뀐 파일을 보여 준 뒤 생성
node plugin/scripts/sync-upstream.mjs --draft-patches      # 처리 필요 줄만 claude -p 로 보내 줄 패치를 만든다(최대 3회)
```

- 변환 규칙: `vendor/rename-map.json`(이름, 도구, 모델, 경로 표, 제외 목록과 사유, 금지어, 허용 줄 해시).
- 줄 패치: `vendor/patches/<원본 경로>.json`, `{ 원본 줄 SHA-256: 바꿀 줄 | null }`. 바꿀 줄에도 규칙 변환이 다시 적용된다. 원본보다 2배 넘게 긴 패치는 거부한다.
- 덧붙임: `vendor/overlay/<생성 스킬 이름>.prepend.md`는 그 스킬 앞머리 바로 뒤에 들어간다(`dgs-mode`, `dgs-create-verification-skill`). `vendor/overlay/router-exclude.json`의 플레이북은 라우터 목록과 생성물에서 빠진다.
- 생성은 같은 입력에 바이트 단위로 같은 결과를 낸다. 시험: `node --test`(upstream, mode, gate 시험).
