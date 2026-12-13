/**
 * المخطط — مطابق تمامًا لمخطط قاعدة D1 الحقيقية في الإنتاج (مستخرج 2026-11-23).
 * كل الجمل «إضافية فقط»: CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS
 * ولا يوجد أي DROP أو DELETE أو تصفير. على الإنتاج تكون كلها لا-عمليات (no-op).
 */

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'lawyer',
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  email TEXT,
  permissions TEXT,
  -- تفويض مؤقت لاعتماد المستندات (يُقرأ فقط ما لم ينتهِ وقته)
  approval_delegate_id TEXT,
  approval_delegate_until TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- رموز وصول قصيرة العمر لرابط ملف أو طباعة واحد.
-- لا تُقبل كجلسة، ويجب أن يطابق مسارها المسار المخزن حرفيًا.
CREATE TABLE IF NOT EXISTS access_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  path TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

/* دعوات فتح الحساب لأول مرة: الرمز الخام لا يُحفظ، فقط بصمته، وينتهي سريعًا. */
CREATE TABLE IF NOT EXISTS login_invites (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'فرد',
  phone TEXT NOT NULL,
  whatsapp TEXT,
  email TEXT,
  address TEXT,
  national_id TEXT,
  status TEXT NOT NULL DEFAULT 'نشط',
  notes TEXT,
  guardian_name TEXT,
  guardian_relation TEXT,
  guardian_phone TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY,
  case_number TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  type TEXT NOT NULL,
  court TEXT NOT NULL,
  judge TEXT,
  circuit TEXT,
  status TEXT NOT NULL DEFAULT 'قيد النظر',
  subject TEXT NOT NULL,
  next_hearing TEXT,
  fee_total REAL NOT NULL DEFAULT 0,
  fee_paid REAL NOT NULL DEFAULT 0,
  poa_number TEXT,
  poa_issued_at TEXT,
  poa_expires_at TEXT,
  poa_authority TEXT,
  opened_at TEXT NOT NULL,
  training INTEGER NOT NULL DEFAULT 0,
  assigned_lawyer_id TEXT
);

CREATE TABLE IF NOT EXISTS hearings (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  secretary_code TEXT,
  date TEXT NOT NULL,
  time TEXT,
  decision TEXT DEFAULT '',
  required_action TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'مجدولة',
  attendees TEXT,
  next_date TEXT,
  pdf_url TEXT,
  created_at TEXT NOT NULL,
  by_us TEXT,
  by_opponent TEXT,
  judge_name TEXT,
  circuit_name TEXT,
  clerk_name TEXT,
  clerk_phone TEXT,
  urgent_note TEXT,
  minutes_key TEXT,
  minutes_name TEXT,
  minutes_mime TEXT,
  minutes_size INTEGER NOT NULL DEFAULT 0,
  minutes_hash TEXT,
  minutes_uploaded_at TEXT,
  minutes_uploaded_by TEXT,
  minutes_uploader_role TEXT
);

CREATE TABLE IF NOT EXISTS notary_docs (
  id TEXT PRIMARY KEY,
  doc_number TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'deed',
  doc_type TEXT NOT NULL,
  registry_no TEXT,
  doc_date TEXT NOT NULL,
  party_a_name TEXT,
  party_a_id TEXT,
  party_a_phone TEXT,
  party_b_name TEXT,
  party_b_id TEXT,
  party_b_phone TEXT,
  property_desc TEXT,
  boundaries TEXT,
  area_value REAL,
  area_unit TEXT DEFAULT 'متر',
  amount REAL,
  amount_currency TEXT DEFAULT 'YER',
  amount_words TEXT,
  witnesses TEXT,
  husband_name TEXT,
  wife_name TEXT,
  guardian_name TEXT,
  mahr_advance REAL,
  mahr_deferred REAL,
  conditions TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'موثّق',
  file_key TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  ocr_text TEXT NOT NULL DEFAULT '',
  ocr_status TEXT NOT NULL DEFAULT 'pending',
  locked INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notary_docs_date ON notary_docs(doc_date DESC);
CREATE INDEX IF NOT EXISTS idx_notary_docs_category ON notary_docs(category);
CREATE INDEX IF NOT EXISTS idx_notary_docs_number ON notary_docs(doc_number);

CREATE TABLE IF NOT EXISTS case_documents (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  file_hash TEXT,
  uploaded_by TEXT,
  uploader_role TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS archive_documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  year INTEGER NOT NULL,
  type TEXT NOT NULL,
  case_ref TEXT,
  client TEXT,
  ocr_text TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  shelf TEXT,
  barcode TEXT NOT NULL UNIQUE,
  pages INTEGER NOT NULL DEFAULT 1,
  added_at TEXT NOT NULL,
  ocr_quality REAL NOT NULL DEFAULT 0,
  handwritten INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archive_kind TEXT NOT NULL DEFAULT 'أرشيف تاريخي',
  archive_no TEXT,
  court_case_no TEXT,
  category TEXT,
  court TEXT,
  degree TEXT,
  status TEXT,
  judgment_date TEXT,
  judgment_summary TEXT,
  client_capacity TEXT,
  client_phone TEXT,
  opponent TEXT,
  opponent_capacity TEXT,
  lawyer TEXT,
  judge_panel TEXT,
  experts TEXT,
  file_key TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  file_hash TEXT,
  file_uploaded_at TEXT,
  linked_library INTEGER NOT NULL DEFAULT 0,
  library_source_id TEXT,
  library_note TEXT,
  locked INTEGER NOT NULL DEFAULT 1,
  locked_at TEXT
);

CREATE TABLE IF NOT EXISTS finance_agreements (
  id TEXT PRIMARY KEY,
  case_id TEXT,
  client_id TEXT,
  kind TEXT NOT NULL DEFAULT 'أتعاب قضية',
  title TEXT NOT NULL,
  billing_mode TEXT NOT NULL DEFAULT 'مبلغ مقطوع',
  total_amount REAL NOT NULL DEFAULT 0,
  per_session_amount REAL NOT NULL DEFAULT 0,
  installments_json TEXT,
  clauses_json TEXT,
  status TEXT NOT NULL DEFAULT 'مسودة',
  signed_key TEXT,
  signed_name TEXT,
  signed_mime TEXT,
  signed_size INTEGER NOT NULL DEFAULT 0,
  signed_hash TEXT,
  signed_at TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_charges (
  id TEXT PRIMARY KEY,
  case_id TEXT,
  client_id TEXT,
  agreement_id TEXT,
  hearing_id TEXT,
  title TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  due_date TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  seq INTEGER NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  case_id TEXT,
  currency TEXT NOT NULL DEFAULT 'YER',
  issue_date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'مستحقة',
  subtotal REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid_amount REAL NOT NULL DEFAULT 0,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES finance_invoices(id) ON DELETE CASCADE,
  schedule_id TEXT,
  description TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_transactions (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL DEFAULT 'قبض',
  kind TEXT NOT NULL,
  case_id TEXT,
  client_id TEXT,
  agreement_id TEXT,
  charge_id TEXT,
  amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'YER',
  method TEXT NOT NULL DEFAULT 'نقدًا',
  reference TEXT,
  txn_date TEXT NOT NULL,
  payee TEXT,
  beneficiary TEXT,
  note TEXT,
  voucher_key TEXT,
  voucher_name TEXT,
  voucher_mime TEXT,
  voucher_size INTEGER NOT NULL DEFAULT 0,
  voucher_hash TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

/* الوكلاء الماليون (محصّلون/مندوبون) — جدول إضافي فقط */
CREATE TABLE IF NOT EXISTS finance_agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  id_number TEXT,
  kind TEXT NOT NULL DEFAULT 'محصّل',
  commission_rate REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS arbitration_cases (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'قيد الإعداد',
  opened_at TEXT NOT NULL,
  parties_json TEXT NOT NULL DEFAULT '[]',
  agreement_json TEXT NOT NULL DEFAULT '{}',
  tribunal_type TEXT NOT NULL DEFAULT 'هيئة ثلاثية',
  arbitrators_json TEXT NOT NULL DEFAULT '[]',
  secretary TEXT,
  deadline_months INTEGER NOT NULL DEFAULT 6,
  deadline_start TEXT NOT NULL,
  sessions_json TEXT NOT NULL DEFAULT '[]',
  docs_json TEXT NOT NULL DEFAULT '[]',
  draft_json TEXT NOT NULL DEFAULT '{}',
  award_json TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS estate_cases (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  deceased_name TEXT NOT NULL,
  deceased_national_id TEXT,
  death_date TEXT NOT NULL,
  court TEXT,
  authority_type TEXT NOT NULL DEFAULT 'اختيار رضائي',
  division_basis TEXT,
  commissioners_mode TEXT NOT NULL DEFAULT 'قسّام فرد',
  commissioners TEXT,
  representatives TEXT,
  notaries TEXT,
  engineers TEXT,
  estate_value REAL NOT NULL DEFAULT 0,
  debts REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'قيد الحصر',
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS estate_heirs (
  id TEXT PRIMARY KEY,
  estate_id TEXT NOT NULL REFERENCES estate_cases(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relation TEXT NOT NULL,
  age INTEGER,
  status TEXT NOT NULL DEFAULT 'حي',
  guardian TEXT,
  guardian_relation TEXT,
  guardian_phone TEXT,
  guardian_document_id TEXT,
  notes TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS estate_parcels (
  id TEXT PRIMARY KEY,
  estate_id TEXT NOT NULL REFERENCES estate_cases(id) ON DELETE CASCADE,
  place TEXT NOT NULL,
  area REAL NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'متر مربع',
  price REAL NOT NULL DEFAULT 0,
  north TEXT, south TEXT, east TEXT, west TEXT,
  map_document_id TEXT,
  engineer TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS estate_sessions (
  id TEXT PRIMARY KEY,
  estate_id TEXT NOT NULL REFERENCES estate_cases(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL DEFAULT 1,
  date TEXT NOT NULL,
  time TEXT,
  place TEXT,
  attendees TEXT,
  decisions TEXT,
  next_date TEXT,
  status TEXT NOT NULL DEFAULT 'مجدولة',
  created_at TEXT NOT NULL,
  secretary_name TEXT,
  minutes_json TEXT,
  minutes_status TEXT NOT NULL DEFAULT 'none',
  minutes_updated_at TEXT,
  minutes_updated_by TEXT,
  minutes_archived_at TEXT
);

CREATE TABLE IF NOT EXISTS estate_documents (
  id TEXT PRIMARY KEY,
  estate_id TEXT NOT NULL REFERENCES estate_cases(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  heir_id TEXT, session_id TEXT, parcel_id TEXT,
  uploaded_by TEXT,
  created_at TEXT NOT NULL,
  pages_count INTEGER NOT NULL DEFAULT 1,
  presented_by TEXT,
  description TEXT
);

/* ربط القضية بمراجع المكتبة القانونية — جدول إضافي فقط */
CREATE TABLE IF NOT EXISTS case_library_links (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES legal_sources(id) ON DELETE CASCADE,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(case_id, source_id)
);

CREATE TABLE IF NOT EXISTS estate_assignments (
  id TEXT PRIMARY KEY,
  estate_id TEXT NOT NULL REFERENCES estate_cases(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(estate_id, user_id)
);

CREATE TABLE IF NOT EXISTS estate_audit_log (
  id TEXT PRIMARY KEY,
  estate_id TEXT NOT NULL REFERENCES estate_cases(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL,
  changes_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS legal_sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  reference TEXT NOT NULL,
  law TEXT,
  text TEXT NOT NULL,
  keywords_json TEXT NOT NULL DEFAULT '[]',
  year INTEGER,
  weight REAL NOT NULL DEFAULT 0.7,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  court TEXT,
  degree TEXT,
  attachment_key TEXT,
  attachment_name TEXT,
  attachment_mime TEXT,
  attachment_size INTEGER NOT NULL DEFAULT 0,
  attachment_hash TEXT,
  archive_doc_id TEXT,
  source_key TEXT,
  source_url TEXT,
  source_org TEXT,
  source_type TEXT,
  search_text TEXT,
  imported_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  assignee TEXT,
  role TEXT,
  priority TEXT NOT NULL DEFAULT 'عادي',
  due TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  case_ref TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'نظام',
  at TEXT NOT NULL,
  unread INTEGER NOT NULL DEFAULT 1,
  -- مستلم محدَّد (إشعار شخصي)؛ NULL = إشعار عام لكل المكتب
  user_id TEXT
);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS operation_log (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  user_name TEXT,
  role TEXT,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL DEFAULT 0,
  ip TEXT,
  user_agent TEXT,
  at TEXT NOT NULL
);

/* سجل التدقيق القانوني — القيم قبل/بعد لكل تعديل أو حذف في السجلات الحساسة */
CREATE TABLE IF NOT EXISTS audit_trail (
  id TEXT PRIMARY KEY,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT,
  actor_role TEXT,
  before_json TEXT,
  after_json TEXT,
  ip TEXT,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_failures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  ip TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS office_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS currency_rates (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  rate_to_yer REAL NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS client_trust_transactions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'إيداع',
  amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'YER',
  method TEXT NOT NULL DEFAULT 'نقدًا',
  reference TEXT,
  txn_date TEXT NOT NULL,
  beneficiary TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_deadlines (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  hearing_id TEXT,
  kind TEXT NOT NULL,
  basis TEXT,
  start_date TEXT NOT NULL,
  days INTEGER NOT NULL DEFAULT 15,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'مفتوح',
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* أقساط الأتعاب المرنة — كل قسط صف مستقل مرتبط بالقضية (إضافة فقط) */
CREATE TABLE IF NOT EXISTS case_installments (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL DEFAULT 1,
  label TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  due_date TEXT,
  condition TEXT,
  paid INTEGER NOT NULL DEFAULT 0,
  paid_at TEXT,
  transaction_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* واجهة موحّدة لبنود الأتعاب: case_fee_schedules هي أقساط الأتعاب الفعلية */
CREATE VIEW IF NOT EXISTS case_fee_schedules AS
SELECT i.id, i.case_id, i.seq, i.label, i.amount, i.due_date, i.condition,
       i.paid, i.paid_at, i.transaction_id, i.created_at, i.updated_at,
       c.case_number, c.fee_currency AS currency, c.client_id
  FROM case_installments i
  JOIN cases c ON c.id = i.case_id;

/* أتعاب الجلسات — صف لكل جلسة حضرها المحامي وحالة سدادها (إضافة فقط) */
CREATE TABLE IF NOT EXISTS case_session_fees (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  hearing_id TEXT,
  session_date TEXT,
  amount REAL NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0,
  paid_at TEXT,
  transaction_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* الدليل القضائي — محاكم الاستئناف والابتدائية والنيابات لكل محافظة (إضافة فقط) */
CREATE TABLE IF NOT EXISTS court_directory (
  id TEXT PRIMARY KEY,
  governorate TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  parent TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

/* مستندات الموكل (الوكالة، الهوية، الأوليات) — إضافة فقط */
CREATE TABLE IF NOT EXISTS sync_imports (
  package_id TEXT PRIMARY KEY,
  hearing_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  document_id TEXT,
  pdf_key TEXT,
  imported_by TEXT,
  imported_at TEXT NOT NULL
);

/* تذكيرات الجلسات — صف لكل مستلم (مدير/محامٍ/موكل) ولكل قناة، وتمنع التكرار */
CREATE TABLE IF NOT EXISTS hearing_reminders (
  id TEXT PRIMARY KEY,
  hearing_id TEXT NOT NULL,
  case_id TEXT,
  user_id TEXT,
  recipient TEXT NOT NULL DEFAULT 'lawyer',
  channel TEXT NOT NULL DEFAULT 'inapp',
  target TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  days_before INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  read_at TEXT
);

CREATE TABLE IF NOT EXISTS client_documents (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'أخرى',
  title TEXT NOT NULL,
  file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT,
  uploader_role TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS client_archive (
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
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_archive_ref ON client_archive(client_id, kind, ref_id);
CREATE INDEX IF NOT EXISTS idx_client_archive_date ON client_archive(client_id, happened_at, created_at);

CREATE TABLE IF NOT EXISTS client_poas (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  poa_number TEXT NOT NULL,
  court_reg_no TEXT,
  court_name TEXT,
  issued_at TEXT,
  clients_names TEXT,
  file_key TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_prior_actions (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  entity TEXT NOT NULL,
  action_date TEXT,
  summary TEXT,
  file_key TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_drafts (
  id TEXT PRIMARY KEY,
  case_id TEXT REFERENCES cases(id) ON DELETE SET NULL,
  client_id TEXT REFERENCES clients(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'مذكرة دفاع',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  library_refs TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  parent_id TEXT,
  locked INTEGER NOT NULL DEFAULT 0,
  approved_by_name TEXT,
  approved_at TEXT,
  -- النسخة المعتمدة الأصلية: PDF محفوظ + بصمة SHA-256 (لا يُعاد توليدها عند الطباعة)
  approved_pdf_key TEXT,
  approved_sha256 TEXT,
  approved_pdf_size INTEGER,
  -- طلب الاعتماد (يضعه من لا يملك الاعتماد)، وبيانات آخر إرجاع
  approval_requested_at TEXT,
  returned_reason TEXT,
  returned_by_name TEXT,
  returned_at TEXT
);

`;

/** أعمدة تُضاف فقط إذا كانت ناقصة (لا حذف ولا تعديل لبيانات قائمة) */
export const ADDITIVE_COLUMNS = [
  ['access_tokens', 'path', 'TEXT'],
  ['audit_trail', 'ip', 'TEXT'],
  // عزل القضايا لكل محامٍ — عمود جديد اختياري تمامًا
  ['cases', 'assigned_lawyer_id', 'TEXT'],
  // حقول مستقلة عن الترقيم الداخلي: رقم القضية بالمحكمة ورقم التوكيل الرسمي
  ['cases', 'court_case_no', 'TEXT'],
  ['cases', 'official_poa_no', 'TEXT'],
  // من أنشأ الموكّل — يبقى مرئيًا لمن أنشأه قبل فتح أول قضية باسمه
  ['clients', 'created_by', 'TEXT'],
  // فحص تعارض المصالح — بيانات الخصم (إضافة فقط)
  ['cases', 'opponent_name', 'TEXT'],
  ['cases', 'opponent_capacity', 'TEXT'],
  // تعدد العملات — سعر الصرف المحفوظ مع الحركة (إضافة فقط)
  ['finance_transactions', 'rate', 'REAL NOT NULL DEFAULT 1'],
  ['finance_transactions', 'base_amount', 'REAL NOT NULL DEFAULT 0'],
  // تطبيق المحامين — اعتماد مسودات المتدربين ورمز حضور الجلسة
  ['case_documents', 'review_status', "TEXT NOT NULL DEFAULT 'معتمد'"],
  ['case_documents', 'review_note', 'TEXT'],
  ['case_documents', 'reviewed_by', 'TEXT'],
  ['case_documents', 'reviewed_at', 'TEXT'],
  ['hearings', 'attend_code', 'TEXT'],
  // حقيبة الجلسة — قرار الجلسة السابقة والالتزامات وتعليمات المدير (إضافة فقط)
  ['hearings', 'prev_decision', 'TEXT'],
  ['hearings', 'office_commitments', 'TEXT'],
  ['hearings', 'opponent_commitments', 'TEXT'],
  ['hearings', 'manager_instructions', 'TEXT'],
  // التراكيز المحسوبة ونسختها الموقّعة داخل ملف التركة (إضافة فقط)
  ['estate_cases', 'concentration_json', 'TEXT'],
  // ترتيب الملف داخل ملف القضية عند الأرشفة التلقائية
  ['archive_documents', 'case_file_order', 'INTEGER'],
  // المراجع المكتبية المستخدمة في العرائض والمذكرات (إضافة فقط)
  ['case_drafts', 'library_refs', "TEXT NOT NULL DEFAULT '[]'"],
  // شكل الإخراج عند الطباعة: ترويسة المكتب أو الترويسة الرسمية أو صفحة بيضاء
  ['case_drafts', 'letterhead_mode', "TEXT NOT NULL DEFAULT 'office'"],
  // دورة الاعتماد: نسخة مرقّمة، سلف، قفل المتن، ومن اعتمد ومتى
  ['case_drafts', 'version', 'INTEGER NOT NULL DEFAULT 1'],
  ['case_drafts', 'parent_id', 'TEXT'],
  ['case_drafts', 'locked', 'INTEGER NOT NULL DEFAULT 0'],
  ['case_drafts', 'approved_by_name', 'TEXT'],
  ['case_drafts', 'approved_at', 'TEXT'],
  // ملف PDF الأصلي للنسخة المعتمدة وبصمته — إضافة فقط
  ['case_drafts', 'approved_pdf_key', 'TEXT'],
  ['case_drafts', 'approved_sha256', 'TEXT'],
  ['case_drafts', 'approved_pdf_size', 'INTEGER'],
  // صندوق «بانتظار اعتمادي»: وقت الطلب وبيانات الإرجاع بسبب
  ['case_drafts', 'approval_requested_at', 'TEXT'],
  ['case_drafts', 'returned_reason', 'TEXT'],
  ['case_drafts', 'returned_by_name', 'TEXT'],
  ['case_drafts', 'returned_at', 'TEXT'],
  // تفويض مؤقت لمحامٍ آخر بتاريخ انتهاء
  ['users', 'approval_delegate_id', 'TEXT'],
  ['users', 'approval_delegate_until', 'TEXT'],
  // إشعارات شخصية داخل المركز نفسه (NULL = إشعار عام)
  ['notifications', 'user_id', 'TEXT'],
  // صفة واسم من رفع المحضر — تُحفظ وقت الرفع ولا تتغير بتغيير الدور لاحقًا
  ['hearings', 'minutes_uploaded_by', 'TEXT'],
  ['hearings', 'minutes_uploader_role', 'TEXT'],
  ['case_documents', 'uploader_role', 'TEXT'],
  ['client_documents', 'uploader_role', 'TEXT'],
  // بنية «إضافة قضية» وفق الواقع الإجرائي اليمني (إضافة فقط)
  ['cases', 'client_capacity', 'TEXT'],
  ['cases', 'prior_actions', 'TEXT'],
  ['cases', 'venue_type', 'TEXT'],
  ['cases', 'venue_governorate', 'TEXT'],
  ['cases', 'venue_entity', 'TEXT'],
  ['cases', 'venue_branch', 'TEXT'],
  ['cases', 'police_report_no', 'TEXT'],
  ['cases', 'police_report_at', 'TEXT'],
  ['cases', 'prosecution_degree', 'TEXT'],
  ['cases', 'prosecution_case_no', 'TEXT'],
  ['cases', 'court_type', 'TEXT'],
  ['cases', 'court_section', 'TEXT'],
  ['cases', 'court_specialized', 'TEXT'],
  ['cases', 'appeal_division', 'TEXT'],
  ['cases', 'supreme_circuit', 'TEXT'],
  ['cases', 'supreme_panel', 'TEXT'],
  // صورة الوكالة (PDF/سكانر) وبياناتها
  ['cases', 'poa_file_key', 'TEXT'],
  ['cases', 'poa_file_name', 'TEXT'],
  ['cases', 'poa_file_mime', 'TEXT'],
  ['cases', 'poa_file_size', 'INTEGER'],
  // نظام الأتعاب: عقد مقاولة بأقساط أو أتعاب بالجلسة
  ['cases', 'fee_mode', "TEXT NOT NULL DEFAULT 'عقد مقاولة'"],
  ['cases', 'fee_stage', 'TEXT'],
  ['cases', 'fee_currency', "TEXT NOT NULL DEFAULT 'YER'"],
  ['cases', 'session_fee', 'REAL NOT NULL DEFAULT 0'],
  // الشخص المتابع للمكتب من طرف الموكل (بديل حقول ولي الأمر)
  ['clients', 'follower_name', 'TEXT'],
  ['clients', 'follower_relation', 'TEXT'],
  ['clients', 'follower_phone', 'TEXT'],
  ['clients', 'follower_is_agent', 'INTEGER NOT NULL DEFAULT 0'],
  ['clients', 'follower_poa_file_key', 'TEXT'],
  ['clients', 'follower_poa_file_name', 'TEXT'],
  ['clients', 'follower_poa_file_mime', 'TEXT'],
  ['clients', 'follower_poa_file_size', 'INTEGER'],
  // الرفع الذكي: جهة تقديم المستند وترتيبه داخل تبويب الطرف وجلسة التسليم
  ['case_documents', 'party', 'TEXT'],
  ['case_documents', 'doc_seq', 'INTEGER'],
  ['case_documents', 'session_date', 'TEXT'],
  ['case_documents', 'ocr_text', "TEXT NOT NULL DEFAULT ''"],
  ['case_documents', 'ocr_status', "TEXT NOT NULL DEFAULT 'pending'"],
];

export const ADDITIVE_INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_cases_assigned ON cases(assigned_lawyer_id)',
  'CREATE INDEX IF NOT EXISTS idx_hearings_case_date ON hearings(case_id, date)',
  'CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_access_tokens_user ON access_tokens(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_access_tokens_expires ON access_tokens(expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_login_invites_user ON login_invites(user_id, expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_login_invites_expires ON login_invites(expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_clients_name ON clients(name)',
  'CREATE INDEX IF NOT EXISTS idx_clients_created_by ON clients(created_by)',
  'CREATE INDEX IF NOT EXISTS idx_cases_client ON cases(client_id)',
  'CREATE INDEX IF NOT EXISTS idx_deadlines_case_due ON case_deadlines(case_id, due_date)',
  'CREATE INDEX IF NOT EXISTS idx_trust_client ON client_trust_transactions(client_id)',
  'CREATE INDEX IF NOT EXISTS idx_hearings_slot ON hearings(date, time)',
  'CREATE INDEX IF NOT EXISTS idx_documents_review ON case_documents(review_status)',
  'CREATE INDEX IF NOT EXISTS idx_client_documents_client ON client_documents(client_id)',
  // بريد فريد لكل مستخدم (غير حساس لحالة الأحرف) — يفشل بهدوء إن كانت هناك تكرارات قديمة
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(lower(email)) WHERE email IS NOT NULL AND email <> ''",
  'CREATE INDEX IF NOT EXISTS idx_case_library_case ON case_library_links(case_id)',
  'CREATE INDEX IF NOT EXISTS idx_audit_record ON audit_trail(record_id, at)',
  'CREATE INDEX IF NOT EXISTS idx_audit_table_at ON audit_trail(table_name, at)',
  'CREATE INDEX IF NOT EXISTS idx_audit_actor_at ON audit_trail(actor_id, at)',
  'CREATE INDEX IF NOT EXISTS idx_operation_log_user_at ON operation_log(user_id, at)',
  'CREATE INDEX IF NOT EXISTS idx_login_failures_at ON login_failures(at)',
  'CREATE INDEX IF NOT EXISTS idx_hearing_reminders_user ON hearing_reminders(user_id, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_case_drafts_case ON case_drafts(case_id)',
  'CREATE INDEX IF NOT EXISTS idx_case_drafts_updated ON case_drafts(updated_at)',
  'CREATE INDEX IF NOT EXISTS idx_case_drafts_pending ON case_drafts(approval_requested_at, locked)',
  'CREATE INDEX IF NOT EXISTS idx_hearing_reminders_hearing ON hearing_reminders(hearing_id, recipient, channel)',
  'CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, at)',
  'CREATE INDEX IF NOT EXISTS idx_case_installments_case ON case_installments(case_id, seq)',
  'CREATE INDEX IF NOT EXISTS idx_finance_invoices_client ON finance_invoices(client_id, issue_date)',
  'CREATE INDEX IF NOT EXISTS idx_finance_invoices_status ON finance_invoices(status)',
  'CREATE INDEX IF NOT EXISTS idx_finance_invoice_items_invoice ON finance_invoice_items(invoice_id)',
  'CREATE INDEX IF NOT EXISTS idx_finance_invoice_items_schedule ON finance_invoice_items(schedule_id)',
  'CREATE INDEX IF NOT EXISTS idx_case_session_fees_case ON case_session_fees(case_id, session_date)',
  'CREATE INDEX IF NOT EXISTS idx_court_directory_kind ON court_directory(governorate, kind)',
  'CREATE INDEX IF NOT EXISTS idx_client_poas_client ON client_poas(client_id, issued_at)',
  'CREATE INDEX IF NOT EXISTS idx_case_prior_actions_case ON case_prior_actions(case_id, action_date)',
  'CREATE INDEX IF NOT EXISTS idx_case_documents_party ON case_documents(case_id, party, doc_seq)',
  /* فهارس وحدتي التحكيم والتركات: القوائم والجلسات تُقرأ كثيرًا */
  'CREATE INDEX IF NOT EXISTS idx_arb_parties_case ON arb_parties(case_id, sort_order)',
  'CREATE INDEX IF NOT EXISTS idx_arb_sessions_case ON arb_sessions(case_id, seq)',
  'CREATE INDEX IF NOT EXISTS idx_arb_exhibits_session ON arb_exhibits(session_id)',
  'CREATE INDEX IF NOT EXISTS idx_est_heirs_case ON est_heirs(case_id, heir_seq)',
  'CREATE INDEX IF NOT EXISTS idx_est_sessions_case ON est_sessions(case_id, seq)',
  'CREATE INDEX IF NOT EXISTS idx_est_exhibits_session ON est_exhibits(session_id)',
  'CREATE INDEX IF NOT EXISTS idx_est_assets_case ON est_assets(case_id)',
  'CREATE INDEX IF NOT EXISTS idx_est_liabilities_case ON est_liabilities(case_id)',
];
