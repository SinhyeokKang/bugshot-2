import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { FieldRow } from "@/sidepanel/components/FieldRow";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { JiraExtraFieldValue, JiraRequiredField, JiraRequiredFields } from "@/types/jira";
import { sendBg } from "@/lib/bg-client";
import { setExtraFieldValue } from "./extra-fields";

/**
 * 이슈타입의 필수 사용자 필드(Customer 등)를 create 화면처럼 보여준다. Jira가 요구하는데 앱이
 * 보내지 않으면 생성이 거부되므로, 목록을 서버에서 받아 입력을 받는다.
 */
export function RequiredFields({
  projectKey,
  issueTypeId,
  values,
  onChange,
}: {
  projectKey: string | undefined;
  issueTypeId: string | undefined;
  values: JiraExtraFieldValue[] | undefined;
  onChange: (next: JiraExtraFieldValue[] | undefined) => void;
}) {
  const t = useT();
  const [data, setData] = useState<JiraRequiredFields | null>(null);

  useEffect(() => {
    setData(null);
    if (!projectKey || !issueTypeId) return;
    let cancelled = false;
    sendBg<JiraRequiredFields>({ type: "jira.getRequiredFields", projectKey, issueTypeId })
      .then((res) => !cancelled && setData(res))
      .catch(() => !cancelled && setData({ fields: [], unsupported: [] }));
    return () => {
      cancelled = true;
    };
  }, [projectKey, issueTypeId]);

  const fields = data?.fields ?? [];
  const unsupported = data?.unsupported ?? [];
  if (fields.length === 0 && unsupported.length === 0) return null;

  const valueOf = (fieldId: string) => values?.find((v) => v.fieldId === fieldId)?.value ?? "";
  const commit = (field: JiraRequiredField, value: string) =>
    onChange(setExtraFieldValue(values, { fieldId: field.fieldId, kind: field.kind, value }));

  return (
    <>
      {fields.map((field) => (
        <FieldRow key={field.fieldId} label={field.name} required>
          {field.allowedValues ? (
            <Select value={valueOf(field.fieldId) || undefined} onValueChange={(v) => commit(field, v)}>
              <SelectTrigger aria-label={field.name}>
                <SelectValue placeholder={t("jira.requiredField.pick")} />
              </SelectTrigger>
              <SelectContent>
                {field.allowedValues.map((opt) => (
                  <SelectItem key={opt.id} value={opt.id}>
                    {opt.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              aria-label={field.name}
              inputMode={field.kind === "number" ? "decimal" : undefined}
              value={valueOf(field.fieldId)}
              onChange={(e) => commit(field, e.target.value)}
            />
          )}
        </FieldRow>
      ))}
      {unsupported.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("jira.requiredField.unsupported", { names: unsupported.join(", ") })}
        </p>
      )}
    </>
  );
}
