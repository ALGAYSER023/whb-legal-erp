/**
 * طباعة HTML عبر نظام أندرويد (نافذة الطباعة الرسمية).
 * منها «حفظ كملف PDF» أو الطباعة على طابعة، وتعمل دون إنترنت.
 */
import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from './connection';

type PrintPlugin = {
  print(options: { html: string; jobName?: string; baseUrl?: string }): Promise<{ ok: boolean }>;
};

const Plugin = registerPlugin<PrintPlugin>('PrintDocument');

export const nativePrintSupported = (): boolean => isNativeApp();

export async function printHtmlNative(html: string, jobName: string, baseUrl?: string): Promise<void> {
  if (!nativePrintSupported()) throw new Error('الطباعة الأصلية متاحة في تطبيق أندرويد فقط');
  if (!html.trim()) throw new Error('لا يوجد محتوى للطباعة');
  await Plugin.print({ html, jobName, baseUrl: baseUrl || window.location.origin });
}
