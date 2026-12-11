# @dotio/dgs

DGS(Dotio Guardrail System)를 고객 저장소에 설치하고 상태를 확인하는 명령줄 도구입니다. Node.js 18 이상, 외부 패키지 없음.

## 사용법

고객 저장소 폴더 안에서 실행합니다.

```bash
gh auth setup-git
npx -y github:dotio-team/dgs-plugin install
```

`dotio-team/dgs-plugin` 은 공개 배포 저장소입니다(열람만 공개, 사용은 계약 고객만. `dist/plugin-repo/LICENSE`). 이 저장소 main 의 `plugin/`, `cli/` 가 `.github/workflows/sync-plugin-repo.yml` 로 자동 복사되고(고객사 폴더는 넣지 않음), 고객은 따로 권한을 받지 않아도 위 명령으로 설치합니다. 올리기 전에 `scripts/build-plugin-repo.sh` 가 고객사 이름을 찾으면 멈춥니다. `--plugin-source` 를 주지 않으면 이 저장소에서 플러그인을 받습니다.

| 명령 | 하는 일 |
| --- | --- |
| `dgs install [--plugin-source <폴더 또는 git 주소>] [--yes] [--setup-models]` | 사전 점검, 플러그인 설치와 켜기, 상태 표시줄 연결, `.gitignore` 정리, 역할별 모델 설정 기본값 |
| `dgs status` | 브랜치, 플러그인 켜짐 여부, 마지막 검증 결과와 시각(`.dgs/runs/`), 받은 거절 사유 수(`.dgs/rework/`), 이 브랜치의 열린 PR(`gh`가 있을 때) |
| `dgs doctor` | 사전 점검만 실행. 필수(git 저장소, Node, claude, gh 로그인)가 빠지면 종료 코드 1. 권장(Docker, ffmpeg)은 안내만 |
| `dgs uninstall` | install 이 넣은 설정과 install 이 만든 모델 설정 파일만 되돌림. `.dgs/` 와 `.gitignore` 는 그대로 |
| `dgs watch [--pr <번호>] [--demo]` | PR 이 판정, 병합, dev 배포, 배포 검증을 거치는 모습을 실시간으로 보여 주고, 검증이 끝나면 DGS 로고를 띄움. 번호가 없으면 현재 브랜치의 PR. `--demo` 는 인터넷 없이 각본대로 시연. 종료 코드 0 완료, 1 실패, 3 시간 초과 |
| `dgs --version`, `dgs help` | 버전, 한국어 도움말 |

옵션: `--scope project|local`(설정 위치), `--no-animation`(배너 효과 끄기), `--setup-models`(설치 뒤 `claude -p "/dgs:dgs-setup"` 로 모델 설정 대화 실행), `--claude-dir <폴더>`(Claude Code 설정 폴더, 시험용), 환경변수 `DGS_PLUGIN_SOURCE`, `DGS_HOME`(DGS 작업 폴더, 기본 `~/.dgs`), `NO_COLOR`.

`dgs watch` 는 DGS 저장소에서 실행하면 `plugin/scripts/lib/deploy.mjs` 로 GitHub 를 직접 읽고(`--config`, `--interval`, `--timeout` 사용 가능, GitHub CLI 는 `DGS_GH` 또는 `/opt/homebrew/bin/gh`, `/usr/local/bin/gh`, `gh` 순서), 그 파일이 없으면(npm 으로만 설치) 플러그인의 `deploy-watch.mjs` 가 쓰는 `.dgs/deploy.json` 을 읽어 그립니다. 터미널이 아니거나 `NO_COLOR` 가 있으면 애니메이션 없이 바뀐 단계만 한 줄씩 찍습니다.

`dgs.config.json` 이 없으면 만들지 않습니다. 도티오가 고객사에 맞춰 전달합니다.

### 컴퓨터 전체 설치와 작업 공간

고객사 PC 에서 새 서비스도 만들 때는 저장소마다가 아니라 컴퓨터 전체에 설치합니다.

```bash
cd ~/acme   # 고객사 저장소를 모아 두는 폴더
npx -y github:dotio-team/dgs-plugin install --scope user --workspace ~/acme --customer acme --org Acme-dev --sandbox-profile acme-sandbox
```

- 플러그인이 `~/.claude/settings.json` 에 켜집니다. 저장소 밖에서도 설치되고 `.gitignore` 는 건드리지 않습니다.
- `--workspace` 폴더에 `.dgs-workspace.json`(고객사 id, GitHub 조직, AWS 프로필)을 둡니다.
- DGS 가 켜지는 곳: `dgs.config.json` 이 있는 저장소(전부 켜짐), 작업 공간 안이지만 설정이 없는 새 폴더·새 저장소(기본 안전 규칙만, 상태 표시줄 "DOTIO 작업 공간"), 그 밖의 폴더(아무것도 하지 않음).
- 설치는 마켓플레이스 항목에 `autoUpdate: true` 를 넣습니다. 제3자 마켓플레이스는 자동 업데이트가 기본으로 꺼져 있기 때문입니다(공식 문서 plugins/install.md). 배포 저장소는 동기화마다 버전에 커밋 번호를 붙여 새 버전으로 인식되게 합니다.

## install 이 디스크에 바꾸는 것

두 번째 실행부터는 아무것도 바꾸지 않고 "이미 모두 설치되어 있어서 바꾼 것이 없습니다"라고 알립니다.

1. 프로젝트 설정 파일에 세 가지를 합칩니다(다른 키와 들여쓰기는 그대로, 임시 파일에 쓴 뒤 바꿔 넣음, DGS 항목이 없을 때의 원래 내용은 저장소 밖 `$DGS_HOME/backups/` 에 보관하고 uninstall 때 지움, JSON 이 깨져 있으면 아무것도 쓰지 않고 멈춤).
   - `extraKnownMarketplaces["dotio-dgs"]`: 플러그인이 들어 있는 마켓플레이스 위치
   - `enabledPlugins["dgs@dotio-dgs"]: true`
   - `statusLine`: 플러그인의 `scripts/statusline.mjs` 를 실행. 이미 다른 상태 표시줄이 있으면 덮어쓰지 않고 알립니다.
   - 저장 위치: git 주소로 설치하면 공용 `.claude/settings.json`, 내 컴퓨터의 폴더로 설치하면 `.claude/settings.local.json`(경로가 컴퓨터마다 다르기 때문). `--scope` 로 바꿀 수 있습니다.
2. `claude plugin marketplace add`, `claude plugin install dgs@dotio-dgs --scope <project|local>` 을 실행합니다. Claude Code 가 `~/.claude/plugins/` 아래에 기록을 남깁니다(`--claude-dir` 를 주면 `CLAUDE_CONFIG_DIR` 로 그 폴더에 남깁니다). 같은 출처의 마켓플레이스 기록과 플러그인 설치 기록이 이미 있으면 실행하지 않고, 같은 이름의 마켓플레이스가 다른 출처로 등록되어 있으면 다시 등록합니다. 둘 중 하나라도 실패하면 설정 파일을 쓰지 않고 1 로 끝납니다. 그래서 이 단계가 1번보다 먼저 돕니다.
3. 로컬 플러그인 폴더(마켓플레이스 파일이 없는 폴더)는 `$DGS_HOME/marketplaces/dotio-dgs/` 로 복사하고 `marketplace.json` 을 만듭니다. 플러그인 폴더 자체는 건드리지 않습니다.
4. `.gitignore` 에 `.dgs/` 를 추가합니다(로컬 범위면 `.claude/settings.local.json` 도).
5. `<Claude Code 설정 폴더>/rules/dgs-models.md`(기본 `~/.claude/rules/`, `--claude-dir` 를 주면 그 폴더)가 없으면 역할별 모델 기본값으로 만듭니다. 이미 있으면 건드리지 않습니다. 첫 줄은 "dgs install 이 썼다"는 표식 주석이고, `dgs uninstall` 은 첫 줄이 이 표식일 때만 지웁니다. 기본값은 코드와 판단 역할(feature, refactoring / bug-fix / perf-issue / hillclimb / judgment and prose) `opus xhigh`, swarm workers `opus high`, 다양성 심사석(arena runners, arena cross-judge pool, interrogate reviewers) `inherit-parent` 입니다. `--setup-models` 를 주면 이어서 `claude -p "/dgs:dgs-setup"` 을 실행해 쓸 수 있는 모델을 감지해 다시 정합니다.

## 설치 방식을 이렇게 정한 근거 (공식 문서로 확인)

- 플러그인은 폴더 하나만으로는 설치되지 않고 "마켓플레이스"(`.claude-plugin/marketplace.json`)를 거쳐야 합니다.
- 비대화형 설치는 셸 명령 `claude plugin marketplace add <출처>` 와 `claude plugin install <플러그인>@<마켓플레이스> --scope project|local|user` 로 됩니다. 출처는 로컬 폴더, git 주소, GitHub `owner/repo` 가 모두 됩니다. 비공개 저장소는 이미 쓰고 있는 git 인증(`gh auth login` 등)으로 받습니다.
- 프로젝트 설정의 `enabledPlugins` 만으로는 받아지지 않고(각자 `claude plugin install ... --scope project` 필요), 로컬 폴더 마켓플레이스의 상대 경로 플러그인은 제자리에서 바로 읽힙니다.
- 프로젝트 설정의 `statusLine` 은 `{ "type": "command", "command": "..." }` 형식이고, 작업 폴더를 신뢰한 뒤에야 보입니다.
- 설정 파일은 `.claude/settings.json`(공용), `.claude/settings.local.json`(내 것, 더 우선), `~/.claude/settings.json`(사용자) 순으로 합쳐집니다.

확인한 문서:

- https://code.claude.com/docs/llms.txt (문서 목록)
- https://code.claude.com/docs/en/plugins/install.md (설치, 범위, 셸 설치)
- https://code.claude.com/docs/en/plugins/cli-reference.md (`claude plugin` 명령과 옵션)
- https://code.claude.com/docs/en/plugins/marketplace-reference.md (marketplace.json, 출처 종류, `extraKnownMarketplaces`)
- https://code.claude.com/docs/en/plugins/loading.md (`enabledPlugins`, 프로젝트 설정 플러그인, 캐시 위치)
- https://code.claude.com/docs/en/settings.md (설정 파일과 우선순위)
- https://code.claude.com/docs/en/statusline.md (`statusLine` 설정)
- https://code.claude.com/docs/en/setup.md (Claude Code 설치 안내)

## 아직 확정하지 못한 것

- `statusLine.command` 에서 `${CLAUDE_PLUGIN_ROOT}` 를 쓸 수 있다는 문서를 찾지 못했습니다. 그래서 로컬 설치는 플러그인 스크립트의 절대 경로를, git 설치는 `$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json` 에서 지금 저장소의 `installPath` 를 읽는 셸 식을 씁니다(없으면 마지막 기록). 캐시에는 지난 버전 폴더도 남고 폴더 이름 순서가 버전 순서가 아니어서 폴더 목록으로 고르지 않습니다. 이 파일은 Claude Code 내부 기록이라 형식이 바뀌면 맞지 않을 수 있습니다.
- git 주소 설치는 그 저장소 루트에 `.claude-plugin/marketplace.json`(마켓플레이스 이름 `dotio-dgs`, 플러그인 이름 `dgs`)이 있어야 합니다. 이 도구는 그 이름을 전제로 합니다.
- `known_marketplaces.json`, `installed_plugins.json` 의 내부 형식은 문서에 없어서, 이름이 들어 있는지만 느슨하게 봅니다(멱등 판단용).
- 시험은 Claude Code 2.1.327 로 로컬 폴더 설치까지 확인했습니다. git 주소 설치는 실제 저장소로 확인하지 않았습니다.

## 로컬에서 시험하기

단위 시험(이 컴퓨터 환경에 의존하지 않음):

```bash
cd cli && node --test
```

임시 저장소에서 직접 돌려 보기(실제 `~/.claude` 와 실제 프로젝트를 건드리지 않음):

```bash
T=$(mktemp -d) && cd "$T" && git init -q
export DGS_HOME="$T/dgs-home"
node /경로/DOTIO_DGS/cli/bin/dgs.mjs install --plugin-source /경로/DOTIO_DGS/plugin --claude-dir "$T/claude" --yes
node /경로/DOTIO_DGS/cli/bin/dgs.mjs status --claude-dir "$T/claude"
node /경로/DOTIO_DGS/cli/bin/dgs.mjs uninstall --claude-dir "$T/claude"
```

색 없는 출력은 `NO_COLOR=1` 을 앞에 붙입니다.

## 구조

- `bin/dgs.mjs` 진입점, `src/cli.mjs` 명령 해석
- `src/brand.mjs` 브랜드 모듈(interfaces.md 5번 계약: `banner`, `tag`, `ok`, `fail`, `dim`, `useColor`)
- `src/prereqs.mjs` 사전 점검(실행 함수를 주입해서 시험), `src/settings.mjs` 설정 합치기, `src/plugin-source.mjs` 플러그인 위치 해석
- `src/install.mjs`, `src/status.mjs`, `src/uninstall.mjs`, `src/models.mjs`(역할별 모델 설정 파일)
