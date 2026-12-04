import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { RequiredFields } from "../RequiredFields";

vi.mock("@/i18n", () => ({
  useT: () => (key: string, params?: Record<string, string>) =>
    params ? `${key}:${params.names}` : key,
}));

const sendBg = vi.fn();
vi.mock("@/lib/bg-client", () => ({
  sendBg: (req: unknown) => sendBg(req),
}));

beforeEach(() => {
  sendBg.mockReset();
});

describe("RequiredFields — 이슈타입의 필수 사용자 필드", () => {
  it("필수 텍스트 필드를 그리고 입력을 extraFields 항목으로 올린다", async () => {
    sendBg.mockResolvedValue({
      fields: [{ fieldId: "customfield_1", name: "Note", kind: "text" }],
      unsupported: [],
    });
    const onChange = vi.fn();
    render(
      <RequiredFields projectKey="WEB" issueTypeId="10001" values={undefined} onChange={onChange} />,
    );

    const input = await screen.findByLabelText("Note");
    await userEvent.type(input, "x");

    expect(sendBg).toHaveBeenCalledWith({
      type: "jira.getRequiredFields",
      projectKey: "WEB",
      issueTypeId: "10001",
    });
    expect(onChange).toHaveBeenLastCalledWith([
      { fieldId: "customfield_1", kind: "text", value: "x" },
    ]);
  });

  it("지원하지 않는 필수 필드는 이름과 함께 안내한다", async () => {
    sendBg.mockResolvedValue({ fields: [], unsupported: ["Account"] });
    render(<RequiredFields projectKey="WEB" issueTypeId="10001" values={undefined} onChange={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText("jira.requiredField.unsupported:Account")).toBeTruthy(),
    );
  });

  it("필수 필드가 없으면 아무것도 그리지 않는다", async () => {
    sendBg.mockResolvedValue({ fields: [], unsupported: [] });
    const { container } = render(
      <RequiredFields projectKey="WEB" issueTypeId="10001" values={undefined} onChange={vi.fn()} />,
    );
    await waitFor(() => expect(sendBg).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
