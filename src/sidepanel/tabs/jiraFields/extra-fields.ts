import type { JiraExtraFieldValue } from "@/types/jira";

/** 필드 하나의 값을 갈아끼운다. 빈 값은 목록에서 뺀다 — 제출이 빈 필드를 싣지 않게 한다. */
export function setExtraFieldValue(
  list: JiraExtraFieldValue[] | undefined,
  entry: JiraExtraFieldValue,
): JiraExtraFieldValue[] | undefined {
  const rest = (list ?? []).filter((e) => e.fieldId !== entry.fieldId);
  if (!entry.value.trim()) return rest.length > 0 ? rest : undefined;
  return [...rest, entry];
}
