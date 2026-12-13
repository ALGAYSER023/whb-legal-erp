/**
 * إشعارات الرفع: عندما يرفع السكرتير أو أمين السر محضرًا أو مرفقًا،
 * يصل إشعار فوري لمدير المكتب والمحامي المسؤول (والمنشئ للتحكيم/التركات).
 */
import { ROLE_LABELS } from '../shared/modules.js';

export const staffRoleLabel = (role) => ROLE_LABELS[String(role || '')] || 'مستخدم';

/** إشعار شخصي لمستخدم واحد — لا يُفشل عملية الرفع الأصلية. */
async function notifyOne(env, userId, text, kind) {
  if (!userId) return;
  try {
    await env.DB.prepare(
      'INSERT INTO notifications (id, user_id, text, kind, at, unread) VALUES (?,?,?,?,?,1)'
    )
      .bind(crypto.randomUUID(), userId, text.slice(0, 900), kind || 'رفع محضر', new Date().toISOString())
      .run();
  } catch {
    /* مركز الإشعارات غير مهيأ — الرفع يبقى ناجحًا */
  }
}

/**
 * يعيد إشعار الرفع للمدير والمحامي المسؤول.
 * setActorShare=false يمنع إرسال الإشعار لنفس من رفع الملف.
 */
export async function notifyUpload(env, actor, { title, detail = '', caseId = '', lawyerId = '', extraUserIds = [] } = {}) {
  if (!env?.DB) return;
  let admins = [];
  try {
    const rows = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all();
    admins = (rows.results || []).map((r) => r.id);
  } catch {
    admins = [];
  }
  const recipients = new Set([...admins, lawyerId, ...extraUserIds].filter(Boolean));
  recipients.delete(actor?.id);
  const when = new Date().toLocaleString('ar-YE', { dateStyle: 'short', timeStyle: 'short' });
  const by = `${actor?.name || actor?.username || 'مستخدم'} — ${staffRoleLabel(actor?.role)}`;
  const message = `${title} — رُفع بواسطة: ${by} — ${when}${detail ? ` — ${detail}` : ''}`;
  for (const userId of recipients) await notifyOne(env, userId, message, 'رفع محضر');
  return { notified: recipients.size, message };
}
