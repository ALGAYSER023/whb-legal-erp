/**
 * تنفيذ دفعة إدراجات دفعةً واحدة.
 *
 * - D1 (السحابة والنسخة المحلية) يوفّر `batch` داخل معاملة واحدة: أي فشل
 *   يتراجع تلقائيًا عن كل عبارات الدفعة.
 * - إن غاب `batch` في محوّل آخر، تُنفَّذ العبارات بالتسلسل مع حذف الصفوف
 *   المدرجة عند فشل أي منها (تراجع تعويضي) بدل ترك جزء من الدفعة مؤرشفًا.
 *
 * الفحص الكامل للعناصر يبقى مسؤولية المستدعي قبل بناء العبارات؛ هذه الدالة
 * تضمن فقط أن الإدراج كله ينجح أو لا يبقى منه شيء.
 */
export async function runInsertBatch(env, statements, { table, ids } = {}) {
  if (!Array.isArray(statements) || statements.length === 0) return;
  if (typeof env?.DB?.batch === 'function') return env.DB.batch(statements);

  for (let index = 0; index < statements.length; index += 1) {
    try {
      await statements[index].run();
    } catch (error) {
      if (table && Array.isArray(ids)) {
        for (let done = 0; done < index; done += 1) {
          if (!ids[done]) continue;
          try {
            await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(ids[done]).run();
          } catch {
            /* تعذّر التنظيف — يُبلَّغ عن فشل الدفعة الأصلي */
          }
        }
      }
      throw error;
    }
  }
}
