# DGS (Dotio Guardrail System)

Claude Code 로 만든 변경을 사람의 승인 없이도 안전하게 운영에 내보내도록 돕는 도티오의 가드레일입니다. 이 저장소는 설치용입니다. 고치지 마세요. 도티오 저장소에서 자동으로 복사됩니다.

## 설치

준비물: Node.js 18 이상, Claude Code, GitHub CLI 로그인(`gh auth login`, 이 저장소를 읽을 권한이 있는 계정).

먼저 이 저장소를 볼 수 있는 계정인지 확인합니다.

```bash
gh repo view dotio-team/dgs-plugin
```

저장소 소개 글이 나오면 다음 단계로 넘어가면 됩니다. `Could not resolve to a Repository` 라는 글이 나오면 지금 로그인한 GitHub 계정에는 이 저장소를 볼 권한이 없습니다. 이때 설치 명령을 실행하면 아무 안내 없이 멈추니, 아래 명령으로 GitHub 아이디를 확인해 도티오에 알려 주세요. 권한을 받은 뒤 처음부터 다시 하면 됩니다.

```bash
gh api user --jq .login
```

확인이 됐으면 회사 저장소 폴더 안에서 한 번 실행합니다.

```bash
gh auth setup-git
npx -y github:dotio-team/dgs-plugin install
```

설치가 끝나면 Claude Code 를 다시 열면 됩니다. 슬래시 명령은 따로 외울 필요가 없습니다.

## 그 밖의 명령

| 명령 | 하는 일 |
| --- | --- |
| `npx -y github:dotio-team/dgs-plugin status` | 설치 상태, 마지막 검증 결과, 열린 PR |
| `npx -y github:dotio-team/dgs-plugin doctor` | 준비물 점검 |
| `npx -y github:dotio-team/dgs-plugin uninstall` | 설치한 설정 되돌리기 |

문제가 생기면 도티오에 알려 주세요.
