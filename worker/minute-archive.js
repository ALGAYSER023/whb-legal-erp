/**
 * أرشفة النسخة الموقّعة وقفل المحضر — خطوات واحدة للتحكيم والتركات:
 * فحص وجود الملف وبصمته، ثم قفل الجلسة ومستنداتها، ثم صياغة وسم التدقيق.
 * كل ما يخصّ الوحدة (اسم الجدول، أعمدة إضافية، سجل التدقيق) يمرّره المحرك.
 */
import { fileStoredProblem } from './upload-files.js';
import { signedMinutesReview } from './minute-seal.js';
import { staffRoleLabel } from './upload-notify.js';

const clamp = (value, max) => String(value ?? '').trim().slice(0, max);

export async function archiveSignedMinute(
  env,
  { table, exhibitsTable, sessionId, minuteNo, body, user, expected, now, checkTextNames = true, extraSet = '', extraValues = [] }
) {
  const fileKey = clamp(body?.file_key, 500);
  const fileName = clamp(body?.file_name, 300);
  const decisions = clamp(body?.decisions, 20000);

  const stored = await fileStoredProblem(env, fileKey, true);
  if (stored) return { error: `نسخة المحضر الموقّع إلزامية — ${stored}`, status: 400 };

  const seal = await signedMinutesReview(env, {
    key: fileKey,
    fileName,
    ref: minuteNo,
    expected,
    checkTextNames,
  });
  if (seal.problem) return { error: `لم تُؤرشف النسخة: ${seal.problem}`, status: 400 };

  /* الاسم والصفة وقت الأرشفة — يظهران بجانب المحضر في السجل */
  const archivedBy = `${user.name || user.username} — ${staffRoleLabel(user.role)}`;
  await env.DB.prepare(
    `UPDATE ${table} SET status = 'archived_locked', minutes_file_key = ?, minutes_file_name = ?,
       decisions = COALESCE(NULLIF(?, ''), decisions),
       ${extraSet ? `${extraSet},` : ''} minutes_paper_only = ?, archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?`
  )
    .bind(fileKey, fileName, decisions, ...extraValues, seal.paperOnly ? 1 : 0, now, archivedBy, now, sessionId)
    .run();
  await env.DB.prepare(`UPDATE ${exhibitsTable} SET locked = 1 WHERE session_id = ?`).bind(sessionId).run();

  /* النسخة الورقية بلا بصمة تُسجّل باسم ملفها حتى يعرف المكتب سبب غياب البصمة */
  const note = seal.paperOnly ? ` — نسخة ورقية بلا بصمة QR (${fileName || 'بلا اسم'})` : '';
  return { ok: true, paperOnly: seal.paperOnly, fileKey, fileName, note };
}
