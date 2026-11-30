# DGS (Dotio Guardrail System)

Claude Code 로 만든 변경을 사람의 승인 없이도 안전하게 운영에 내보내도록 돕는 도티오의 가드레일입니다. 이 저장소는 설치용입니다. 고치지 마세요. 도티오 저장소에서 자동으로 복사됩니다.

## 설치

준비물: Node.js 18 이상, Claude Code, GitHub CLI 로그인(`gh auth login`).

회사 저장소 폴더 안에서 한 번 실행합니다.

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

## 라이선스

이 저장소는 공개되어 있지만 오픈소스가 아닙니다. 도티오와 이용 계약을 맺은 고객만 계약 기간 동안 쓸 수 있습니다. 자세한 내용은 [LICENSE](LICENSE) 에 있습니다. pstack 에서 온 부분은 MIT 라이선스를 따릅니다([plugin/NOTICE](plugin/NOTICE)).
