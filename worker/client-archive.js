/**
 * ملف الأرشيف الموحّد لكل موكل.
 *
 * - مجلد رئيسي في الأرشيف باسم الموكل (arc_cases بمصدر client:<id>).
 * - جدول client_archive يسجّل كل توكيل وقضية ومستند ومحضر بالترتيب الزمني.
 * - كل ملف فعلي يُضاف إلى مجلد الموكل مرة واحدة (بمفتاح الملف)، فيظهر داخل
 *   الأرشيف الذكي وبحثه النصي، ويبقى مرتبطًا بالقضية نفسها.
 */
import { addDocument, ensureArcSchema, nextArchiveNo } from './arc-engine.js';

const uuid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const text = (v, max = 400) => String(v ?? '').trim().slice(0, max);
let schemaReady = false;

export async function ensureClientArchiveSchema(env) {
  if (schemaReady) return;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS client_archive (
          id TEXT PRIMARY KEY,
          client_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          ref_id TEXT,
          title TEXT NOT NULL,
          poa_number TEXT,
          case_number TEXT,
          happened_at TEXT,
          file_key TEXT,
          file_name TEXT,
          file_mime TEXT,
          file_size INTEGER NOT NULL DEFAULT 0,
          created_by TEXT,
          created_at TEXT NOT NULL
        )`
      ),
      env.DB.prepare(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_client_archive_ref ON client_archive(client_id, kind, ref_id)'
      ),
      env.DB.prepare(
        'CREATE INDEX IF NOT EXISTS idx_client_archive_date ON client_archive(client_id, happened_at, created_at)'
      ),
    ]);
    schemaReady = true;
  } catch {
    /* الجداول موجودة أو القاعدة قيد التهيئة */
  }
}

/** المجلد الرئيسي للموكل داخل الأرشيف — يُنشأ مرة واحدة ويُعاد استخدامه. */
export async function ensureClientArcFolder(env, user, clientRow) {
  if (!clientRow?.id) return null;
  await ensureArcSchema(env);
  const sourceKey = `client:${clientRow.id}`;
  const existing = await env.DB.prepare('SELECT * FROM arc_cases WHERE source_case_id = ?').bind(sourceKey).first();
  if (existing) return existing;
  const year = Number(String(clientRow.created_at || '').slice(0, 4)) || new Date().getFullYear();
  /* بادئة ARC لملف الموكل حتى لا يختلط بترقيم القضايا CAS */
  const archiveNo = await nextArchiveNo(env, 'موكل', year);
  const id = uuid();
  const now = nowIso();
  const name = text(clientRow.name, 200) || 'موكل';
  try {
    await env.DB.prepare(
      `INSERT INTO arc_cases
        (id, archive_no, archive_kind, court_case_no, title, subject, category, open_year,
         client_name, client_role, opponents_json, status, source_case_id, created_by, created_at,
         updated_at, locked, search_text)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`
    )
      .bind(
        id,
        archiveNo,
        'ساري',
        null,
        `ملف الموكل: ${name}`.slice(0, 300),
        'ملف موكل موحّد: التوكيلات والقضايا والمستندات والمحاضر',
        'مدني',
        Math.min(2100, Math.max(1900, year)),
        name,
        '',
        '[]',
        clientRow.status || 'نشط',
        sourceKey,
        user?.id || '',
        now,
        now,
        `${name} ${clientRow.code || ''} ${clientRow.phone || ''}`.slice(0, 4000)
      )
      .run();
    return await env.DB.prepare('SELECT * FROM arc_cases WHERE id = ?').bind(id).first();
  } catch {
    return await env.DB.prepare('SELECT * FROM arc_cases WHERE source_case_id = ?').bind(sourceKey).first();
  }
}

/**
 * يسجّل حدثًا في ملف الموكل ويضيف ملفه (إن وُجد) إلى مجلد الأرشيف.
 * kind: poa | case | document | minute | hearing
 */
export async function archiveClientEntry(env, user, entry) {
  const clientId = text(entry?.clientId, 100);
  if (!clientId) return null;
  await ensureClientArchiveSchema(env);
  const kind = ['poa', 'case', 'document', 'minute', 'hearing'].includes(entry.kind) ? entry.kind : 'document';
  const refId = text(entry.refId, 120) || uuid();
  const title = text(entry.title, 300) || 'عنصر في ملف الموكل';
  const now = nowIso();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO client_archive
      (id, client_id, kind, ref_id, title, poa_number, case_number, happened_at,
       file_key, file_name, file_mime, file_size, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(
      uuid(),
      clientId,
      kind,
      refId,
      title,
      text(entry.poaNumber, 80) || null,
      text(entry.caseNumber, 120) || null,
      text(entry.happenedAt, 40) || now.slice(0, 10),
      text(entry.fileKey, 500) || null,
      text(entry.fileName, 300) || null,
      text(entry.fileMime, 120) || null,
      Math.max(0, Number(entry.fileSize) || 0),
      user?.id || '',
      now
    )
    .run();

  if (entry.fileKey) {
    const client = await env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(clientId).first();
    if (client) {
      const folder = await ensureClientArcFolder(env, user, client);
      if (folder?.id) {
        const duplicate = await env.DB.prepare('SELECT id FROM arc_documents WHERE arc_id = ? AND file_key = ?')
          .bind(folder.id, entry.fileKey)
          .first();
        if (!duplicate) {
          await addDocument(env, user, folder.id, {
            file_key: entry.fileKey,
            file_name: entry.fileName || 'مستند',
            mime: entry.fileMime,
            size: entry.fileSize,
            title,
            doc_kind: kind === 'poa' ? 'وكالة' : kind === 'minute' ? 'محضر' : 'أخرى',
            tags: [entry.caseNumber, entry.poaNumber].filter(Boolean).join(' '),
          }).catch(() => null);
        }
      }
    }
  }
  return { client_id: clientId, kind, ref_id: refId, title };
}

/** يقرأ مجلد الموكل من الأرشيف لإزالة تكرار قديم (تعديل/حذف وكالة). */
export async function removeClientArchiveEntry(env, clientId, kind, refId) {
  await ensureClientArchiveSchema(env);
  await env.DB.prepare('DELETE FROM client_archive WHERE client_id = ? AND kind = ? AND ref_id = ?')
    .bind(clientId, kind, refId)
    .run()
    .catch(() => {});
}
