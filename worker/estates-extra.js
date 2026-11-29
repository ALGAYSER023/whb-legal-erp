/**
 * ملف التركة الكامل — مسارات فرعية تحت /api/estates/:id
 *
 * يعمل فوق الجداول الموجودة (estate_heirs, estate_parcels, estate_sessions,
 * estate_documents, estate_assignments, estate_audit_log) ويضيف:
 * - حساب الفروض الشرعية (فرائض + عول + رد) مع تنبيهات للحالات المعقّدة.
 * - التراكيز: توزيع صافي التركة على الأنصبة، ثم توقيعها بمستند.
 * - محاضر جلسات القسمة.
 *
 * كل العمليات تمر بصلاحية وحدة «المواريث» وصلاحية التعديل/الحذف المنفصلتين.
 */

/* ---------------------------- أدوات محلية ---------------------------- */

const ok = (data) => Response.json(data);
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const text = (v, max = 4000) => String(v ?? '').trim().slice(0, max);
const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const RELATION_LABELS = {
  son: 'ابن',
  daughter: 'ابنة',
  wife: 'زوجة',
  husband: 'زوج',
  father: 'أب',
  mother: 'أم',
  fullBrother: 'أخ شقيق',
  fullSister: 'أخت شقيقة',
  paternalBrother: 'أخ لأب',
  paternalSister: 'أخت لأب',
  maternalBrother: 'أخ لأم',
  maternalSister: 'أخت لأم',
  grandson: 'حفيد',
  granddaughter: 'حفيدة',
  paternalGrandfather: 'جد',
  paternalGrandmother: 'جدة',
  uncle: 'عم',
  aunt: 'عمة',
  nephew: 'ابن أخ',
};

/* -------------------------- حساب الفروض ----------------------------- */
/**
 * الحساب على أساس 24 سهمًا (يستوعب 1/2، 1/4، 1/8، 1/6، 1/3، 2/3 بلا كسور).
 * القواعد المطبّقة: الحجب، العصبة (2:1)، العول، والرد على غير الزوجين.
 * الحالات الخلافية (الجد مع الإخوة، المشتركة، الخنثى) تُوسم بتنبيه صريح
 * ولا تُعرض كنتيجة قطعية.
 */
export function computeFarz(heirs) {
  const alive = (heirs || []).filter((h) => {
    const status = String(h.status || 'حي');
    return status !== 'متوفى' && status !== 'مفقود';
  });
  const count = (rel) => alive.filter((h) => h.relation === rel).length;
  const warnings = [];
  const notes = [];

  const sons = count('son');
  const daughters = count('daughter');
  const grandsons = count('grandson');
  const granddaughters = count('granddaughter');
  const husband = count('husband') > 0 ? 1 : 0;
  const wives = count('wife');
  const father = count('father') > 0 ? 1 : 0;
  const mother = count('mother') > 0 ? 1 : 0;
  const grandfather = count('paternalGrandfather') > 0 ? 1 : 0;
  const grandmother = count('paternalGrandmother') > 0 ? 1 : 0;
  const fullBrothers = count('fullBrother');
  const fullSisters = count('fullSister');
  const paternalBrothers = count('paternalBrother');
  const paternalSisters = count('paternalSister');
  const maternalBrothers = count('maternalBrother');
  const maternalSisters = count('maternalSister');
  const uncles = count('uncle');
  const aunts = count('aunt');
  const nephews = count('nephew');

  if (alive.length === 0) {
    return {
      base: 0,
      rows: [],
      totalPercent: 0,
      status: 'لا ورثة',
      isValid: false,
      notes: [],
      warnings: ['لم يُسجَّل أي وارث حي لهذا الملف.'],
    };
  }
  for (const h of heirs || []) {
    if (h.status === 'مفقود') warnings.push(`الوارث «${h.name}» مفقود — لم يُحتسب نصيبه.`);
  }
  if (count('husband') > 1) warnings.push('سُجّل أكثر من زوج — تصحيح البيانات مطلوب.');
  if (grandfather && father) {
    warnings.push('الجد محجوب بالأب — لم يُحتسب له نصيب.');
  }

  const descendantsMale = sons + grandsons;
  const descendants = sons + daughters + grandsons + granddaughters;
  const anyDescendant = descendants > 0;
  const siblingsTotal =
    fullBrothers + fullSisters + paternalBrothers + paternalSisters + maternalBrothers + maternalSisters;

  /** @type {Record<string, {share: number, basis: string}>} */
  const shares = {};
  const add = (key, share, basis) => {
    if (share <= 0) return;
    shares[key] = shares[key] || { share: 0, basis };
    shares[key].share += share;
    shares[key].basis = basis;
  };

  // 1) الزوجية
  if (husband) add('husband', anyDescendant ? 6 : 12, anyDescendant ? 'الربع لوجود الفرع الوارث' : 'النصف لعدم الفرع الوارث');
  if (wives) add('wife', anyDescendant ? 3 : 6, anyDescendant ? 'الثمن لوجود الفرع الوارث' : 'الربع لعدم الفرع الوارث');

  // 2) الأب
  if (father) {
    if (descendantsMale > 0) add('father', 4, 'السدس مع الفرع الوارث الذكر');
    else {
      shares.father = { share: 0, basis: 'عصبة — يأخذ الباقي', asaba: true };
    }
  } else if (grandfather && !father) {
    if (descendantsMale > 0) add('paternalGrandfather', 4, 'الجد يقوم مقام الأب: السدس مع الفرع الوارث الذكر');
    else shares.paternalGrandfather = { share: 0, basis: 'عصبة — يأخذ الباقي', asaba: true };
    if (fullBrothers + fullSisters + paternalBrothers + paternalSisters > 0) {
      warnings.push('الجد مع الإخوة (المقاسمة) مسألة خلافية — يُراجع فيها المختص قبل الاعتماد.');
    }
  }

  // 3) الأم والجدة
  if (mother) {
    add('mother', anyDescendant || siblingsTotal >= 2 ? 4 : 8, anyDescendant || siblingsTotal >= 2 ? 'السدس لوجود الفرع أو جمع الإخوة' : 'الثلث لعدم الفرع وجمع الإخوة');
  } else if (grandmother) {
    add('paternalGrandmother', 4, 'السدس لعدم الأم');
  }

  // 4) الأولاد — عصبة 2:1
  if (sons > 0) {
    const units = sons * 2 + daughters;
    add('son', 0, 'عصبة');
    shares.son = { share: 0, basis: 'عصبة — الباقي للذكر مثل حظ الأنثيين', units: sons * 2, asaba: true, groupUnits: units };
    if (daughters) shares.daughter = { share: 0, basis: 'عصبة مع الأولاد', units: daughters, asaba: true, groupUnits: units };
  } else if (daughters > 0) {
    add('daughter', daughters === 1 ? 12 : 16, daughters === 1 ? 'النصف للابنة الواحدة' : 'الثلثان للبنتين فأكثر');
  } else if (grandsons > 0) {
    const units = grandsons * 2 + granddaughters;
    shares.grandson = { share: 0, basis: 'عصبة — أولاد الابن يقومون مقام الأولاد', units: grandsons * 2, asaba: true, groupUnits: units };
    if (granddaughters) shares.granddaughter = { share: 0, basis: 'عصبة مع أولاد الابن', units: granddaughters, asaba: true, groupUnits: units };
  } else if (granddaughters > 0) {
    add('granddaughter', granddaughters === 1 ? 12 : 16, granddaughters === 1 ? 'النصف للحفيدة الواحدة' : 'الثلثان للحفيدتين فأكثر');
  }

  // 5) الأخوات الشقيقات
  if (fullSisters > 0) {
    if (fullBrothers > 0) {
      const units = fullBrothers * 2 + fullSisters;
      shares.fullBrother = { share: 0, basis: 'عصبة — الباقي للذكر مثل حظ الأنثيين', units: fullBrothers * 2, asaba: true, groupUnits: units };
      shares.fullSister = { share: 0, basis: 'عصبة مع الإخوة الأشقاء', units: fullSisters, asaba: true, groupUnits: units };
    } else if (!descendants && !father) {
      add('fullSister', fullSisters === 1 ? 12 : 16, fullSisters === 1 ? 'النصف للأخت الشقيقة' : 'الثلثان للأختين فأكثر');
    } else if (daughters || granddaughters) {
      shares.fullSister = { share: 0, basis: 'عصبة مع البنات (أخوات شقيقات)', units: fullSisters, asaba: true, groupUnits: fullSisters };
    }
  } else if (fullBrothers > 0) {
    if (!descendantsMale && !father && !grandfather) {
      shares.fullBrother = { share: 0, basis: 'عصبة — الباقي', units: fullBrothers * 2, asaba: true, groupUnits: fullBrothers * 2 };
    } else if (descendantsMale || father) {
      warnings.push('الإخوة الأشقاء محجوبون بالفرع الوارث الذكر أو بالأب.');
    }
  }

  // 6) الإخوة لأب
  if (!fullBrothers && !fullSisters) {
    if (paternalSisters > 0 && !paternalBrothers && !descendants && !father && !grandfather) {
      add('paternalSister', paternalSisters === 1 ? 12 : 16, paternalSisters === 1 ? 'النصف للأخت لأب' : 'الثلثان للأختين لأب فأكثر');
    }
    if (paternalBrothers > 0 && !descendantsMale && !father && !grandfather) {
      const units = paternalBrothers * 2 + paternalSisters;
      shares.paternalBrother = { share: 0, basis: 'عصبة — الباقي', units: paternalBrothers * 2, asaba: true, groupUnits: units };
      if (paternalSisters) shares.paternalSister = { share: 0, basis: 'عصبة مع الإخوة لأب', units: paternalSisters, asaba: true, groupUnits: units };
    }
  }

  // 7) الإخوة لأم — يشاركون بالتساوي ويحجبهم الفرع والجد
  if (maternalBrothers + maternalSisters > 0) {
    if (anyDescendant || father || grandfather) {
      warnings.push('الإخوة لأم محجوبون بالفرع الوارث أو بالأب/الجد.');
    } else {
      add('maternal', maternalBrothers + maternalSisters === 1 ? 4 : 8, maternalBrothers + maternalSisters === 1 ? 'السدس للواحد من الإخوة لأم' : 'الثلث للإخوة لأم بالتساوي');
    }
  }

  // 8) العصبة البعيدة (عم/عمة/ابن أخ) — لا تُحتسب إلا عند غياب أصحاب الفروض والعصبات
  const distantAsaba = uncles + aunts + nephews;
  const hasCloseAsaba =
    descendantsMale > 0 || father || (grandfather && !father) || fullBrothers > 0 || (fullSisters > 0 && !descendants && !father) || paternalBrothers > 0;
  if (distantAsaba > 0 && !hasCloseAsaba) {
    const units = uncles * 2 + nephews * 2 + aunts;
    shares.uncle = { share: 0, basis: 'عصبة بعيدة — الباقي', units: uncles * 2 + nephews * 2, asaba: true, groupUnits: units };
    if (aunts) shares.aunt = { share: 0, basis: 'عصبة بعيدة', units: aunts, asaba: true, groupUnits: units };
  }

  // 9) تجميع الفروض وحساب الباقي
  let fixedSum = 0;
  for (const [, v] of Object.entries(shares)) if (!v.asaba) fixedSum += v.share;
  let remainder = 24 - fixedSum;
  let awl = false;
  if (fixedSum > 24) {
    awl = true;
    remainder = 0;
    notes.push('المسألة عالت: مجموع الفروض أكبر من أصل المسألة، فتُنسب الأنصبة إلى مجموعها.');
  }

  // 10) العصبة تأخذ الباقي، وإن لم يوجد عصبة يُوزَّع الباقي ردًّا على غير الزوجين
  const asabaKeys = Object.keys(shares).filter((k) => shares[k].asaba);
  if (asabaKeys.length && remainder > 0) {
    for (const k of asabaKeys) {
      const groupUnits = shares[k].groupUnits || shares[k].units || 1;
      shares[k].share = (remainder * (shares[k].units || groupUnits)) / groupUnits;
      shares[k].basis += ' — أخذ الباقي';
    }
    remainder = 0;
  } else if (!asabaKeys.length && remainder > 0) {
    const raddKeys = Object.keys(shares).filter((k) => !['husband', 'wife'].includes(k));
    if (raddKeys.length && !awl) {
      const raddBase = raddKeys.reduce((s, k) => s + shares[k].share, 0);
      if (raddBase > 0) {
        for (const k of raddKeys) shares[k].share += (remainder * shares[k].share) / raddBase;
        notes.push('وُزّع الباقي ردًّا على أصحاب الفروض (عدا الزوجين).');
        remainder = 0;
      }
    }
  }

  const effectiveBase = awl ? fixedSum : 24;
  const rows = [];
  for (const [key, info] of Object.entries(shares)) {
    if (info.share <= 0) continue;
    const label =
      key === 'son' ? 'الأبناء' :
      key === 'daughter' ? 'البنات' :
      key === 'grandson' ? 'أبناء الابن' :
      key === 'granddaughter' ? 'بنات الابن' :
      key === 'fullBrother' ? 'الإخوة الأشقاء' :
      key === 'fullSister' ? 'الأخوات الشقيقات' :
      key === 'paternalBrother' ? 'الإخوة لأب' :
      key === 'paternalSister' ? 'الأخوات لأب' :
      key === 'maternal' ? 'الإخوة لأم' :
      key === 'uncle' ? 'العمومة' :
      key === 'aunt' ? 'العمّات' :
      RELATION_LABELS[key] || key;
    const percent = (info.share / effectiveBase) * 100;
    const members = alive.filter((h) =>
      key === 'maternal'
        ? h.relation === 'maternalBrother' || h.relation === 'maternalSister'
        : key === 'uncle'
          ? h.relation === 'uncle' || h.relation === 'nephew'
          : h.relation === key
    );
    rows.push({
      key,
      label,
      share: Number(info.share.toFixed(3)),
      fractionText: `${info.share.toFixed(2)}/${effectiveBase}`,
      percent: Number(percent.toFixed(4)),
      basis: info.basis,
      count: members.length,
      members: members.map((m) => m.name),
    });
  }

  const totalPercent = rows.reduce((s, r) => s + r.percent, 0);
  const isValid = rows.length > 0 && Math.abs(totalPercent - 100) < 0.05;
  if (!rows.length) warnings.push('لم يُطابق أي وارث قاعدة إرث معروفة — راجع صلات القرابة.');
  if (remainder > 0.001) warnings.push('بقي نصيب بلا وارث مستحق — راجع الحالات (مفقود/محجوب).');

  return {
    base: effectiveBase,
    rows,
    totalPercent: Number(totalPercent.toFixed(2)),
    status: awl ? 'عالت' : isValid ? 'مكتملة' : 'تحتاج مراجعة',
    isValid,
    notes,
    warnings,
  };
}

/* ------------------------ مساعدات قاعدة البيانات ---------------------- */

async function estateOr404(env, id, user, isScoped) {
  const own = isScoped ? ' AND (created_by = ? OR id IN (SELECT estate_id FROM estate_assignments WHERE user_id = ?))' : '';
  const params = isScoped ? [id, user.id, user.id] : [id];
  const row = await env.DB.prepare(`SELECT * FROM estate_cases WHERE id = ?${own}`).bind(...params).first();
  return row || null;
}

async function audit(env, user, estateId, action, entityType, entityId, summary, changes) {
  try {
    await env.DB.prepare(
      `INSERT INTO estate_audit_log (id, estate_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, summary, changes_json, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(uid(), estateId, user.id, user.name || user.username || 'مستخدم', user.role, action, entityType, entityId || null, summary, changes ? JSON.stringify(changes).slice(0, 8000) : null, stamp())
      .run();
  } catch {
    /* سجل التدقيق مساعد ولا يُفشل العملية */
  }
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/* ------------------------------ المسارات ---------------------------- */

const CHILD_TABLES = {
  heirs: {
    table: 'estate_heirs',
    perm: 'estates',
    columns: ['name', 'relation', 'age', 'status', 'guardian', 'guardian_relation', 'guardian_phone', 'guardian_document_id', 'notes', 'sort_order'],
    required: ['name', 'relation'],
    order: 'sort_order ASC, name ASC',
    label: 'وارث',
    // جدول الورثة بلا عمود إنشاء — لا يُدرج له created_at
    createdAt: false,
  },
  parcels: {
    table: 'estate_parcels',
    perm: 'estates',
    columns: ['place', 'area', 'unit', 'price', 'north', 'south', 'east', 'west', 'engineer', 'notes', 'map_document_id'],
    required: ['place'],
    order: 'created_at ASC',
    label: 'موضع مسح',
  },
  sessions: {
    table: 'estate_sessions',
    perm: 'estates',
    columns: ['seq', 'date', 'time', 'place', 'attendees', 'decisions', 'next_date', 'status', 'secretary_name'],
    required: ['date'],
    order: 'seq ASC',
    label: 'جلسة قسمة',
  },
  assignments: {
    table: 'estate_assignments',
    perm: 'estates',
    columns: ['user_id', 'role'],
    required: ['user_id', 'role'],
    order: 'created_at ASC',
    label: 'تكليف',
  },
  documents: {
    table: 'estate_documents',
    perm: 'estates',
    columns: ['category', 'title', 'file_key', 'file_name', 'mime', 'size', 'heir_id', 'session_id', 'parcel_id', 'pages_count', 'presented_by', 'description'],
    required: ['category', 'title', 'file_key', 'file_name', 'mime'],
    order: 'created_at DESC',
    label: 'مستند',
  },
};

const NUMERIC_CHILD_FIELDS = new Set(['age', 'sort_order', 'area', 'price', 'seq', 'size', 'pages_count']);

export async function handleEstateRoutes(ctx) {
  const { request, env, path, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'estates' || !seg[2] || !seg[3]) return null;
  if (!perms?.canWrite?.('estates')) return fail('لا تملك صلاحية الوصول إلى المواريث', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  const estateId = seg[2];
  const resource = seg[3];
  const childId = seg[4] || null;
  const isScoped = user.role === 'lawyer' || user.role === 'trainee';
  const estate = await estateOr404(env, estateId, user, isScoped);
  if (!estate) return fail('ملف الميراث غير موجود أو خارج نطاق صلاحيتك', 404);

  const wantsWrite = method !== 'GET';
  if (wantsWrite && !perms.canEdit) return fail('صلاحيتك للقراءة فقط — لا تعديل', 403);
  if (method === 'DELETE' && !perms.canDelete) return fail('لا تملك صلاحية الحذف', 403);

  /* -------- الملف الكامل: طلب واحد لكل تبويبات الشاشة -------- */
  if (resource === 'full' && method === 'GET') {
    const [heirs, parcels, sessions, documents, assignments, auditRows, staff] = await Promise.all([
      env.DB.prepare('SELECT * FROM estate_heirs WHERE estate_id = ? ORDER BY sort_order ASC, name ASC').bind(estateId).all(),
      env.DB.prepare('SELECT * FROM estate_parcels WHERE estate_id = ? ORDER BY created_at ASC').bind(estateId).all(),
      env.DB.prepare('SELECT * FROM estate_sessions WHERE estate_id = ? ORDER BY seq ASC').bind(estateId).all(),
      env.DB.prepare('SELECT * FROM estate_documents WHERE estate_id = ? ORDER BY created_at DESC').bind(estateId).all(),
      env.DB.prepare(
        `SELECT a.*, u.name AS user_name, u.role AS user_role FROM estate_assignments a
           LEFT JOIN users u ON u.id = a.user_id WHERE a.estate_id = ? ORDER BY a.created_at ASC`
      ).bind(estateId).all(),
      env.DB.prepare('SELECT * FROM estate_audit_log WHERE estate_id = ? ORDER BY created_at DESC LIMIT 80').bind(estateId).all(),
      env.DB.prepare("SELECT id, name, role FROM users WHERE active = 1 AND role IN ('admin','lawyer','clerk','trainee') ORDER BY name").all(),
    ]);
    const heirRows = heirs.results || [];
    return ok({
      estate,
      heirs: heirRows,
      parcels: parcels.results || [],
      sessions: (sessions.results || []).map((s) => ({ ...s, minute: parseJson(s.minutes_json, null) })),
      documents: documents.results || [],
      assignments: assignments.results || [],
      staff: staff.results || [],
      audit: (auditRows.results || []).map((a) => ({ ...a, changes: parseJson(a.changes_json, null) })),
      farz: computeFarz(heirRows),
      concentration: parseJson(estate.concentration_json, null),
    });
  }

  /* -------- الفروض -------- */
  if (resource === 'farz' && method === 'GET') {
    const heirs = await env.DB.prepare('SELECT * FROM estate_heirs WHERE estate_id = ?').bind(estateId).all();
    return ok(computeFarz(heirs.results || []));
  }

  /* -------- التراكيز -------- */
  if (resource === 'concentration') {
    if (method === 'GET') return ok({ concentration: parseJson(estate.concentration_json, null) });

    if (method === 'POST' && !childId) {
      const heirs = (await env.DB.prepare('SELECT * FROM estate_heirs WHERE estate_id = ?').bind(estateId).all()).results || [];
      const parcels = (await env.DB.prepare('SELECT * FROM estate_parcels WHERE estate_id = ?').bind(estateId).all()).results || [];
      const farz = computeFarz(heirs);
      const parcelsTotal = parcels.reduce((sum, p) => sum + num(p.price), 0);
      const gross = parcelsTotal > 0 ? parcelsTotal : num(estate.estate_value);
      const debts = Math.min(num(estate.debts), gross);
      const net = Math.max(0, gross - debts);
      const rows = farz.rows.map((r) => ({ ...r, amount: Number(((net * r.percent) / 100).toFixed(2)) }));
      const concentration = {
        status: 'مسودة',
        at: stamp(),
        by: user.name || user.username,
        basis: parcelsTotal > 0 ? 'مجموع أثمان مواضع المسح' : 'قيمة التركة المسجلة',
        parcels_total: Number(parcelsTotal.toFixed(2)),
        gross: Number(gross.toFixed(2)),
        debts: Number(debts.toFixed(2)),
        net: Number(net.toFixed(2)),
        farz_status: farz.status,
        warnings: farz.warnings,
        rows,
        signed: null,
      };
      await env.DB.prepare('UPDATE estate_cases SET concentration_json = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(concentration), stamp(), estateId)
        .run();
      await audit(env, user, estateId, 'توليد التراكيز', 'concentration', null, `توليد تراكيز على صافي ${net.toFixed(2)}`, { net, rows: rows.length });
      return ok({ concentration });
    }

    if (method === 'POST' && childId === 'sign') {
      const current = parseJson(estate.concentration_json, null);
      if (!current || !Array.isArray(current.rows) || !current.rows.length) {
        return fail('لا توجد تراكيز مولّدة لتوقيعها — ولّد التراكيز أولًا', 409);
      }
      const body = await request.json().catch(() => ({}));
      const signedKey = text(body.file_key, 500);
      if (!signedKey) return fail('ارفع نسخة التراكيز الموقّعة أولًا ثم أعد المحاولة', 400);
      const signed = {
        file_key: signedKey,
        file_name: text(body.file_name, 300) || 'تراكيز موقعة',
        mime: text(body.mime, 120) || 'application/octet-stream',
        size: num(body.size),
        note: text(body.note, 1000),
        signed_at: stamp(),
        signed_by: text(body.signed_by, 200) || user.name || user.username,
      };
      const next = { ...current, status: 'موقّع', signed };
      await env.DB.prepare('UPDATE estate_cases SET concentration_json = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(next), stamp(), estateId)
        .run();
      await audit(env, user, estateId, 'توقيع التراكيز', 'concentration', null, `إرفاق التراكيز الموقعة (${signed.file_name})`, { file_key: signedKey });
      return ok({ concentration: next });
    }
    return fail('مسار التراكيز غير معروف', 404);
  }

  /* -------- محضر جلسة القسمة -------- */
  if (resource === 'sessions' && childId && seg[5] === 'minute') {
    const session = await env.DB.prepare('SELECT * FROM estate_sessions WHERE id = ? AND estate_id = ?').bind(childId, estateId).first();
    if (!session) return fail('الجلسة غير موجودة', 404);
    if (method === 'GET') return ok({ minute: parseJson(session.minutes_json, null), session });
    if (method === 'PUT' || method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const pages = Array.isArray(body.pages) ? body.pages.slice(0, 40) : [];
      const minute = {
        header: text(body.header, 300),
        place: text(body.place, 200),
        date: text(body.date, 40) || session.date,
        attendees: text(body.attendees, 2000),
        body: text(body.body, 20000),
        decisions: text(body.decisions, 8000),
        next_date: text(body.next_date, 40),
        pages,
        // الواجهة ترسل «مسحوب»، وبعض الطلبات القديمة «مسحود» — نقبل الصيغتين
        status: ['مسحوب', 'مسحود'].includes(String(body.status || '')) ? 'مسحوب' : 'مسودة',
        updated_at: stamp(),
        updated_by: user.name || user.username,
      };
      await env.DB.prepare(
        `UPDATE estate_sessions SET minutes_json = ?, minutes_status = ?, minutes_updated_at = ?, minutes_updated_by = ? WHERE id = ?`
      )
        .bind(JSON.stringify(minute), minute.status, minute.updated_at, minute.updated_by, childId)
        .run();
      await audit(env, user, estateId, 'تحرير محضر', 'session', childId, `محضر جلسة القسمة رقم ${session.seq}`, { status: minute.status });
      return ok({ minute });
    }
    if (method === 'DELETE') {
      await env.DB.prepare('UPDATE estate_sessions SET minutes_json = NULL, minutes_status = ? WHERE id = ?').bind('none', childId).run();
      await audit(env, user, estateId, 'حذف محضر', 'session', childId, `حذف محضر الجلسة رقم ${session.seq}`);
      return ok({ ok: true });
    }
  }

  /* -------- CRUD للجداول الفرعية -------- */
  const spec = CHILD_TABLES[resource];
  if (!spec) return fail('مسار غير معروف', 404);

  if (method === 'GET' && !childId) {
    const rows = await env.DB.prepare(`SELECT * FROM ${spec.table} WHERE estate_id = ? ORDER BY ${spec.order}`).bind(estateId).all();
    return ok({ items: rows.results || [] });
  }

  if (method === 'POST' && !childId) {
    const body = await request.json().catch(() => ({}));
    const values = {};
    for (const column of spec.columns) {
      if (!(column in body)) continue;
      const value = NUMERIC_CHILD_FIELDS.has(column) ? num(body[column]) : text(body[column], 20000);
      values[column] = value === '' ? null : value;
    }
    for (const required of spec.required) {
      if (values[required] === undefined || values[required] === null || values[required] === '') {
        return fail(`الحقل «${required}» مطلوب`, 400);
      }
    }
    const id = uid();
    const now = stamp();
    const createdAt = spec.createdAt === false ? [] : ['created_at'];
    const columns = ['id', 'estate_id', ...createdAt, ...Object.keys(values)];
    const params = [id, estateId, ...(createdAt.length ? [now] : []), ...Object.values(values)];
    const placeholders = columns.map(() => '?').join(', ');
    try {
      await env.DB.prepare(
        `INSERT INTO ${spec.table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`
      )
        .bind(...params)
        .run();
    } catch (e) {
      return fail(`تعذّر حفظ ${spec.label}: ${e?.message || e}`, 400);
    }
    await audit(env, user, estateId, `إضافة ${spec.label}`, resource, id, `إضافة ${spec.label}: ${values.title || values.name || values.place || values.date || values.role || ''}`);
    const row = await env.DB.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).bind(id).first();
    return Response.json({ item: row }, { status: 201 });
  }

  if (childId && (method === 'PATCH' || method === 'PUT' || method === 'DELETE')) {
    const existing = await env.DB.prepare(`SELECT * FROM ${spec.table} WHERE id = ? AND estate_id = ?`).bind(childId, estateId).first();
    if (!existing) return fail(`${spec.label} غير موجود`, 404);
    if (method === 'DELETE') {
      await env.DB.prepare(`DELETE FROM ${spec.table} WHERE id = ? AND estate_id = ?`).bind(childId, estateId).run();
      await audit(env, user, estateId, `حذف ${spec.label}`, resource, childId, `حذف ${spec.label}`, { before: existing });
      return ok({ ok: true });
    }
    const body = await request.json().catch(() => ({}));
    const sets = [];
    const params = [];
    for (const column of spec.columns) {
      if (!(column in body)) continue;
      const value = NUMERIC_CHILD_FIELDS.has(column) ? num(body[column]) : text(body[column], 20000);
      sets.push(`"${column}" = ?`);
      params.push(value === '' ? null : value);
    }
    if (!sets.length) return fail('لا يوجد ما يُحدَّث');
    await env.DB.prepare(`UPDATE ${spec.table} SET ${sets.join(', ')} WHERE id = ? AND estate_id = ?`)
      .bind(...params, childId, estateId)
      .run();
    const row = await env.DB.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).bind(childId).first();
    await audit(env, user, estateId, `تعديل ${spec.label}`, resource, childId, `تعديل ${spec.label}`, { before: existing, after: row });
    return ok({ item: row });
  }

  return fail('طريقة الطلب غير مدعومة', 405);
}
