import { describe, expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import { buildZipArchive, captureFilesToZipEntries } from "../zipBundle";

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

function u16(b: Uint8Array, off: number): number {
  return b[off] | (b[off + 1] << 8);
}
function u32(b: Uint8Array, off: number): number {
  return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
}

// 표준 ZIP 리더 역할: EOCD → 중앙 디렉터리 → 로컬 헤더 → raw DEFLATE 해제.
function readZip(zip: Uint8Array): { name: string; crc: number; data: Uint8Array }[] {
  let eocd = -1;
  for (let i = zip.length - 22; i >= 0; i--) {
    if (u32(zip, i) === 0x06054b50) { eocd = i; break; }
  }
  expect(eocd).toBeGreaterThanOrEqual(0);
  const count = u16(zip, eocd + 10);
  let cd = u32(zip, eocd + 16);
  const out: { name: string; crc: number; data: Uint8Array }[] = [];
  for (let n = 0; n < count; n++) {
    expect(u32(zip, cd)).toBe(0x02014b50);
    const crc = u32(zip, cd + 16);
    const compSize = u32(zip, cd + 20);
    const nameLen = u16(zip, cd + 28);
    const extraLen = u16(zip, cd + 30);
    const commentLen = u16(zip, cd + 32);
    const localOff = u32(zip, cd + 42);
    const name = new TextDecoder().decode(zip.subarray(cd + 46, cd + 46 + nameLen));
    const lnameLen = u16(zip, localOff + 26);
    const lextraLen = u16(zip, localOff + 28);
    const dataStart = localOff + 30 + lnameLen + lextraLen;
    const data = new Uint8Array(inflateRawSync(zip.subarray(dataStart, dataStart + compSize)));
    out.push({ name, crc, data });
    cd += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function dataUrl(text: string, mime: string): string {
  return `data:${mime};base64,${Buffer.from(text, "utf8").toString("base64")}`;
}

describe("buildZipArchive", () => {
  it("여러 엔트리를 이름·내용·CRC까지 그대로 왕복시킨다", async () => {
    const blob = await buildZipArchive([
      { name: "logs.html", data: new TextEncoder().encode("<html>로그 ★</html>") },
      { name: "images/screenshot-1.webp", data: new Uint8Array([0, 1, 2, 255, 254]) },
      { name: "empty.txt", data: new Uint8Array(0) },
    ]);
    expect(blob.type).toBe("application/zip");
    const entries = readZip(await bytesOf(blob));
    expect(entries.map((e) => e.name)).toEqual(["logs.html", "images/screenshot-1.webp", "empty.txt"]);
    expect(new TextDecoder().decode(entries[0].data)).toBe("<html>로그 ★</html>");
    expect(Array.from(entries[1].data)).toEqual([0, 1, 2, 255, 254]);
    expect(entries[2].data.length).toBe(0);
  });

  it("엔트리가 없으면 빈 아카이브(EOCD만)를 만든다", async () => {
    const blob = await buildZipArchive([]);
    expect(readZip(await bytesOf(blob))).toEqual([]);
  });
});

describe("captureFilesToZipEntries", () => {
  it("캡처 산출물을 폴더 구조로 펼치고 issue.md를 포함한다", () => {
    const entries = captureFilesToZipEntries(
      {
        video: { filename: "recording.mp4", dataUrl: dataUrl("VID", "video/mp4") },
        images: [
          { filename: "screenshot-1.webp", dataUrl: dataUrl("A", "image/webp") },
          { filename: "before-0.webp", dataUrl: dataUrl("B", "image/webp") },
        ],
        logs: [{ filename: "logs.html", dataUrl: dataUrl("<html/>", "text/html") }],
        attachments: [
          { filename: "id1__spec.pdf", displayName: "spec.pdf", dataUrl: dataUrl("PDF", "application/pdf") },
        ],
      },
      "# 제목\n",
    );
    expect(entries.map((e) => e.name)).toEqual([
      "issue.md",
      "recording.mp4",
      "images/screenshot-1.webp",
      "images/before-0.webp",
      "logs.html",
      "attachments/id1__spec.pdf",
    ]);
    expect(new TextDecoder().decode(entries[0].data)).toBe("# 제목\n");
    expect(new TextDecoder().decode(entries[5].data)).toBe("PDF");
  });

  it("없는 산출물은 건너뛰고 issue.md만 남는다", () => {
    const entries = captureFilesToZipEntries(
      { images: [], logs: [], attachments: [] },
      "body",
    );
    expect(entries.map((e) => e.name)).toEqual(["issue.md"]);
  });
});

describe("bundleZipFilename", () => {
  it("로컬 시각 기준 bugshot-YYYYMMDD-HHmmss.zip 형식으로 만든다", async () => {
    const { bundleZipFilename } = await import("../buildEditorCapture");
    expect(bundleZipFilename(new Date(2026, 0, 2, 3, 4, 5))).toBe("bugshot-20260102-030405.zip");
  });
});
