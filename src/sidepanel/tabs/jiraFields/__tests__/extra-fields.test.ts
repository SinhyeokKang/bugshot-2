import { describe, expect, it } from "vitest";
import { setExtraFieldValue } from "../extra-fields";

const A = { fieldId: "customfield_1", kind: "text" as const, value: "a" };
const B = { fieldId: "customfield_2", kind: "option" as const, value: "10" };

describe("setExtraFieldValue", () => {
  it("목록이 없으면 새 값 하나짜리 목록을 만든다", () => {
    expect(setExtraFieldValue(undefined, A)).toEqual([A]);
  });

  it("같은 fieldId는 교체하고 다른 필드는 유지한다", () => {
    const next = setExtraFieldValue([A, B], { ...A, value: "b" });
    expect(next).toEqual([B, { ...A, value: "b" }]);
  });

  it("빈 값이면 그 필드를 뺀다", () => {
    expect(setExtraFieldValue([A], { ...A, value: "   " })).toBeUndefined();
    expect(setExtraFieldValue([A, B], { ...A, value: "" })).toEqual([B]);
  });
});
