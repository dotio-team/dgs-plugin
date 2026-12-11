// pipeline/checks/tier.mjs 와 같은 규칙(로컬 검증과 판정 서버가 같은 단계를 고른다).
// 작은 변경은 빠른 판정(light)으로 돈다. 정하는 것은 에이전트가 아니라 바뀐 파일과 줄 수다.
// 기준(verify.light)은 도티오 원본 설정에만 있고 고객 저장소 설정으로 느슨하게 못 바꾼다(applyFloor 가 원본 verify 를 쓴다).
// 새 파일·삭제·이름 바꿈, 금지 경로(의존성, 빌드 설정, 백엔드 등)가 하나라도 있으면 전체 판정(full)이다.
export function chooseTier(files, light, matches) {
  if (!light || !files.length) return { tier: 'full' };
  const lines = files.reduce((n, f) => n + (f.additions ?? 0) + (f.deletions ?? 0), 0);
  const why = `바뀐 파일 ${files.length}개, ${lines}줄`;
  if (files.length > (light.maxFiles ?? 0) || lines > (light.maxChangedLines ?? 0)) return { tier: 'full', why };
  if (files.some((f) => f.status !== 'M' || f.binary || matches(f.path, light.deny ?? []))) return { tier: 'full', why };
  return { tier: 'light', why };
}

/** 단계에 맞는 명령만 남긴다. tier 가 없는 명령은 두 단계 모두에서 돈다. */
export const commandsFor = (commands, tier) => commands.filter((c) => !c.tier || c.tier === tier);
