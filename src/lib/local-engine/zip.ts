/**
 * ZIP بسيط بلا ضغط (STORE) لنسخ مستندات الجهاز.
 * لا يعتمد على مكتبة خارجية، ويكتب ويقرأ التنسيق القياسي نفسه.
 * يُستخدم فقط لملفات أنشأها التطبيق؛ الملفات المضغوطة برشاقة deflate مرفوضة.
 */

export type ZipEntry = { name: string; bytes: Uint8Array };

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const EOCD = 0x06054b50;
const UTF8_FLAG = 0x0800;

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let value = i;
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      }
      crcTable[i] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function safeEntryName(name: string): string {
  const clean = String(name || '').replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || clean.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`اسم ملف غير صالح داخل ZIP: ${name}`);
  }
  return clean;
}

function u16(value: number): Uint8Array {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]);
}

function u32(value: number): Uint8Array {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function createZip(entries: ZipEntry[]): Uint8Array {
  if (!entries.length) throw new Error('لا توجد ملفات لإنشاء ZIP');
  const encoder = new TextEncoder();
  const stamp = dosDateTime();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = safeEntryName(entry.name);
    const nameBytes = encoder.encode(name);
    const bytes = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
    const crc = crc32(bytes);
    const local = concat([
      u32(LOCAL),
      u16(20),
      u16(UTF8_FLAG),
      u16(0),
      u16(stamp.time),
      u16(stamp.date),
      u32(crc),
      u32(bytes.length),
      u32(bytes.length),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      bytes,
    ]);
    localParts.push(local);

    centralParts.push(
      concat([
        u32(CENTRAL),
        u16(20),
        u16(20),
        u16(UTF8_FLAG),
        u16(0),
        u16(stamp.time),
        u16(stamp.date),
        u32(crc),
        u32(bytes.length),
        u32(bytes.length),
        u16(nameBytes.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        nameBytes,
      ])
    );
    offset += local.length;
  }

  const central = concat(centralParts);
  const end = concat([
    u32(EOCD),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(central.length),
    u32(offset),
    u16(0),
  ]);
  return concat([...localParts, central, end]);
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = viewOf(data);
  const decoder = new TextDecoder();
  const files = new Map<string, Uint8Array>();
  let offset = 0;

  while (offset + 30 <= data.length && view.getUint32(offset, true) === LOCAL) {
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const crc = view.getUint32(offset + 14, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const size = view.getUint32(offset + 22, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > data.length) throw new Error('ZIP تالف أو مبتور');
    if (flags & 0x08) throw new Error('ZIP ببيانات وصفية مؤجلة غير مدعوم');
    if (method !== 0) throw new Error('ZIP مضغوط غير مدعوم — استخدم نسخة أنشأها التطبيق');
    if (compressedSize !== size) throw new Error('حجم ملف داخل ZIP غير متسق');

    const name = safeEntryName(decoder.decode(data.subarray(nameStart, nameStart + nameLength)));
    const content = data.slice(dataStart, dataEnd);
    if (crc32(content) !== crc) throw new Error(`بصمة ملف ZIP غير مطابقة: ${name}`);
    if (files.has(name)) throw new Error(`ملف مكرر داخل ZIP: ${name}`);
    files.set(name, content);
    offset = dataEnd;
  }

  if (!files.size) throw new Error('ZIP لا يحتوي ملفات صالحة');
  return files;
}
