/**
 * رفع عدة ملفات بالتوازي مع ضغط الصور.
 * يحفظ الترتيب نفسه الذي اختاره المستخدم، ويكمل بقية الدفعة إذا فشل ملف واحد.
 */
import { api } from './api';

export type UploadedFile = {
  key: string;
  name: string;
  mime: string;
  size: number;
  title: string;
};

export type UploadOutcome =
  | { ok: true; index: number; file: UploadedFile; original: File; compressed: boolean }
  | { ok: false; index: number; error: string; original: File };

const baseName = (name: string) => name.replace(/\.[^.]+$/, '').slice(0, 120) || 'مستند';

/** ينفّذ المهام بأربع عمليات متزامنة كحد أقصى، بلا تعليق الواجهة */
async function runLimited<T>(items: T[], limit: number, task: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      await task(items[index], index);
    }
  });
  await Promise.all(workers);
}

export async function uploadFiles(
  files: File[],
  {
    concurrency = 2,
    onProgress,
  }: { concurrency?: number; onProgress?: (done: number, total: number) => void } = {}
): Promise<UploadOutcome[]> {
  const outcomes: UploadOutcome[] = new Array(files.length);
  let done = 0;
  await runLimited(files, Math.max(1, concurrency), async (file, index) => {
    try {
      const res: any = await api.upload(file);
      outcomes[index] = {
        ok: true,
        index,
        original: file,
        compressed: Boolean(res?.compressed),
        file: {
          key: res.key,
          name: res.name || file.name,
          mime: String(res.mime || file.type || 'application/octet-stream'),
          size: Number(res.size) || file.size,
          title: baseName(res.name || file.name),
        },
      };
    } catch (error: any) {
      outcomes[index] = { ok: false, index, error: error?.message || `تعذّر رفع «${file.name}»`, original: file };
    } finally {
      done += 1;
      onProgress?.(done, files.length);
    }
  });
  return outcomes;
}
