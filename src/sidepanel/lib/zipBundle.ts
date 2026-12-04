import type { CaptureFiles } from "./buildCaptureFiles";

// 여러 파일을 한 ZIP으로 묶는다(Jira 없이 로컬 다운로드 전용). 엔트리는 모두 DEFLATE로 압축한다 —
// zipLogsHtml과 같은 이유(Notion WAF가 평문 패턴을 막는 문제)를 그대로 따른다.

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function u16(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff];
}
export function u32(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}

export async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  // Blob.stream()으로 우회 — writer.write(Uint8Array)는 ArrayBuffer 타입 요구라 ArrayBufferLike와 충돌.
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

// 1980-01-01 00:00:00 — DOS time/date 최소값. 첨부 파일 메타라 실제 시간 무관.
const DOS_TIME = 0;
const DOS_DATE = 0x21;
const METHOD_DEFLATE = 8;
// bit 11 = UTF-8 파일명(비ASCII 이름 보존).
const FLAGS = 0x0800;

export async function buildZipArchive(entries: ZipEntry[]): Promise<Blob> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(data);
    const compressed = await deflateRaw(data);
    const lfh = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(FLAGS), ...u16(METHOD_DEFLATE),
      ...u16(DOS_TIME), ...u16(DOS_DATE), ...u32(crc), ...u32(compressed.length),
      ...u32(data.length), ...u16(nameBytes.length), ...u16(0), ...nameBytes,
    ]);
    central.push(new Uint8Array([
      ...u32(0x02014b50), ...u16(0x031e), ...u16(20), ...u16(FLAGS), ...u16(METHOD_DEFLATE),
      ...u16(DOS_TIME), ...u16(DOS_DATE), ...u32(crc), ...u32(compressed.length),
      ...u32(data.length), ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0),
      ...u16(0), ...u32(0), ...u32(offset), ...nameBytes,
    ]));
    parts.push(lfh, compressed);
    offset += lfh.length + compressed.length;
  }

  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length),
    ...u32(cdSize), ...u32(offset), ...u16(0),
  ]);
  return new Blob([...parts, ...central, eocd] as BlobPart[], { type: "application/zip" });
}

// data URL(base64) → 바이트. 스토어 헬퍼를 끌지 않으려고 직접 디코드한다(이 모듈은 순수 유지).
function dataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  const bin = atob(dataUrl.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 캡처 산출물 + 이슈 본문(issue.md)을 ZIP 엔트리 목록으로 펼친다. 없는 항목은 건너뛴다.
export function captureFilesToZipEntries(files: CaptureFiles, issueMarkdown: string): ZipEntry[] {
  const entries: ZipEntry[] = [
    { name: "issue.md", data: new TextEncoder().encode(issueMarkdown) },
  ];
  if (files.video) entries.push({ name: files.video.filename, data: dataUrlBytes(files.video.dataUrl) });
  for (const f of files.images) entries.push({ name: `images/${f.filename}`, data: dataUrlBytes(f.dataUrl) });
  for (const f of files.logs) entries.push({ name: f.filename, data: dataUrlBytes(f.dataUrl) });
  // 파일명은 고유화된 filename을 쓴다 — displayName은 중복될 수 있다.
  for (const f of files.attachments) entries.push({ name: `attachments/${f.filename}`, data: dataUrlBytes(f.dataUrl) });
  return entries;
}
