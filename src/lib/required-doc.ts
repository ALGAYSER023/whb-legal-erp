import { api } from './api';

/** حد ملف الوثيقة الإلزامية — نفس حد الرفع في التطبيق */
export const REQUIRED_DOC_MAX_BYTES = 25 * 1024 * 1024;

/** الوثيقة التي يمنع الخادم إنشاء الجلسة قبل أرشفتها */
export type RequiredDocKind = 'arb-agreement' | 'est-proof';

/**
 * رفع وثيقة إنشاء الجلسة من الجوال وربطها بالملف في خطوة واحدة:
 * يفحص الحجم، يرفع الملف، ثم يحدّث الملف بالحقل الذي يتوقعه الخادم
 * (`agreement_file_key` للتحكيم، و`proof` للتركات) ويعيد الملف المحدّث.
 */
export async function uploadRequiredDoc(kind: RequiredDocKind, caseId: string, file: File) {
  if (file.size > REQUIRED_DOC_MAX_BYTES) throw new Error('الحد الأقصى 25 ميجابايت');
  const up = await api.upload(file);
  return kind === 'arb-agreement'
    ? api.patch(`/arb/cases/${caseId}`, {
        agreement_file_key: up.key,
        agreement_file_name: file.name,
      })
    : api.patch(`/est/cases/${caseId}`, {
        proof: { file_key: up.key, file_name: file.name },
      });
}
