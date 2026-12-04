import { describe, expect, it } from "vitest";
import { pickRequiredFields, toJiraFieldValue } from "../jira-api";

const SPRINT = "com.pyxis.greenhopper.jira:gh-sprint";

describe("pickRequiredFields — create 화면의 필수 사용자 필드", () => {
  it("required가 true인 필드만 고른다", () => {
    const res = pickRequiredFields({
      fields: [{ fieldId: "customfield_1", required: true, name: "Customer", schema: { type: "string", custom: "x:text" } }, { fieldId: "customfield_2", required: false, name: "Optional", schema: { type: "string" } }],
    });
    expect(res.fields.map((f) => f.fieldId)).toEqual(["customfield_1"]);
    expect(res.unsupported).toEqual([]);
  });

  it("표준 필드와 스프린트는 이미 처리되므로 제외한다", () => {
    const res = pickRequiredFields({
      fields: [{ fieldId: "summary", required: true, name: "Summary", schema: { type: "string", system: "summary" } }, { fieldId: "project", required: true, name: "Project", schema: { type: "project", system: "project" } }, { fieldId: "issuetype", required: true, name: "Issue Type", schema: { type: "issuetype", system: "issuetype" } }, { fieldId: "customfield_10020", required: true, name: "Sprint", schema: { type: "array", custom: SPRINT } }],
    });
    expect(res.fields).toEqual([]);
    expect(res.unsupported).toEqual([]);
  });

  it("스키마 타입을 입력 종류로 매핑하고 옵션 목록을 싣는다", () => {
    const res = pickRequiredFields({
      fields: [
        { fieldId: "customfield_1", required: true, name: "Text", schema: { type: "string" } },
        { fieldId: "customfield_2", required: true, name: "Points", schema: { type: "number" } },
        {
          fieldId: "customfield_3",
          required: true,
          name: "Customer",
          schema: { type: "option" },
          allowedValues: [
            { id: "10", value: "Acme" },
            { id: "11", name: "Globex" },
          ],
        },
        {
          fieldId: "customfield_4",
          required: true,
          name: "Teams",
          schema: { type: "array", items: "option" },
          allowedValues: [{ id: "20", value: "Core" }],
        },
      ],
    });
    expect(res.fields).toEqual([
      { fieldId: "customfield_1", name: "Text", kind: "text" },
      { fieldId: "customfield_2", name: "Points", kind: "number" },
      {
        fieldId: "customfield_3",
        name: "Customer",
        kind: "option",
        allowedValues: [
          { id: "10", name: "Acme" },
          { id: "11", name: "Globex" },
        ],
      },
      {
        fieldId: "customfield_4",
        name: "Teams",
        kind: "optionArray",
        allowedValues: [{ id: "20", name: "Core" }],
      },
    ]);
  });

  it("지원하지 않는 타입의 필수 필드는 이름만 unsupported로 돌려준다(조용히 버리지 않는다)", () => {
    const res = pickRequiredFields({
      fields: [{ fieldId: "customfield_9", required: true, name: "Account", schema: { type: "user" } }, { fieldId: "customfield_8", required: true, name: "Due", schema: { type: "date" } }],
    });
    expect(res.fields).toEqual([]);
    expect(res.unsupported).toEqual(["Account", "Due"]);
  });

  it("봉투가 없으면 빈 결과다", () => {
    expect(pickRequiredFields({})).toEqual({ fields: [], unsupported: [] });
  });
});

describe("toJiraFieldValue — 입력 종류별 Jira 페이로드 모양", () => {
  it("text는 문자열 그대로", () => {
    expect(toJiraFieldValue("text", "abc")).toBe("abc");
  });

  it("number는 숫자로 보낸다", () => {
    expect(toJiraFieldValue("number", "3")).toBe(3);
  });

  it("option은 {id}, optionArray는 [{id}]", () => {
    expect(toJiraFieldValue("option", "10")).toEqual({ id: "10" });
    expect(toJiraFieldValue("optionArray", "20")).toEqual([{ id: "20" }]);
  });
});
