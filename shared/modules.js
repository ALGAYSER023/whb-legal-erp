/**
 * سجل الوحدات المشترك بين الـ API والواجهة — مطابَق لمخطط D1 الحقيقي (2026-11-23).
 * field: [type, label, extra]
 *   type: text | password | number | date | textarea | select | ref | file
 *   select: extra = قائمة خيارات، كل خيار نص أو [value, label]
 *   ref:    extra = مفتاح الوحدة المرجعية
 */

const RELATIONS = [
  ['son', 'ابن'],
  ['daughter', 'ابنة'],
  ['wife', 'زوجة'],
  ['husband', 'زوج'],
  ['father', 'أب'],
  ['mother', 'أم'],
  ['fullBrother', 'أخ شقيق'],
  ['fullSister', 'أخت شقيقة'],
  ['paternalBrother', 'أخ لأب'],
  ['paternalSister', 'أخت لأب'],
  ['maternalBrother', 'أخ لأم'],
  ['maternalSister', 'أخت لأم'],
  ['grandson', 'حفيد'],
  ['granddaughter', 'حفيدة'],
  ['paternalGrandfather', 'جد'],
  ['paternalGrandmother', 'جدة'],
  ['uncle', 'عم'],
  ['aunt', 'عمة'],
  ['nephew', 'ابن أخ'],
];

/** قائمة العملات الموحّدة — تُستخدم في الـ API والواجهة والخيارات */
export const CURRENCIES = [
  ['YER', 'ريال يمني'],
  ['USD', 'دولار أمريكي'],
  ['SAR', 'ريال سعودي'],
  ['LYD', 'دينار ليبي'],
];

export const CURRENCY_CODES = CURRENCIES.map(([code]) => code);

export function currencyName(code) {
  return CURRENCIES.find(([c]) => c === code)?.[1] || String(code || '');
}

export const MODULES = {
  clients: {
    table: 'clients',
    label: 'الموكلون',
    singular: 'موكل',
    icon: 'users',
    search: ['name', 'code', 'phone', 'national_id'],
    order: 'created_at DESC',
    perm: 'clients',
    fields: {
      code: ['text', 'رمز الموكّل'],
      name: ['text', 'الاسم الكامل'],
      type: ['select', 'نوع الموكّل', ['فرد', 'شركة', 'جهة', 'ورثة', 'منظمة']],
      phone: ['text', 'الهاتف'],
      whatsapp: ['text', 'واتساب'],
      national_id: ['text', 'الرقم الوطني / السجل'],
      status: ['select', 'الحالة', ['نشط', 'موقوف', 'مؤرشف']],
      email: ['text', 'البريد'],
      address: ['textarea', 'العنوان'],
      follower_name: ['text', 'الشخص المتابع من طرف الموكل'],
      follower_relation: ['text', 'صفته / علاقته بالموكل'],
      follower_phone: ['text', 'هاتف المتابع'],
      follower_is_agent: ['select', 'هل المتابع وكيل عن الموكل وأسند وكالة للمكتب؟', [['0', 'لا'], ['1', 'نعم']]],
      follower_poa_file_key: ['text', 'ملف وكالة المتابع'],
      follower_poa_file_name: ['text', 'اسم ملف وكالة المتابع'],
      follower_poa_file_mime: ['text', 'نوع ملف وكالة المتابع'],
      follower_poa_file_size: ['number', 'حجم ملف وكالة المتابع'],
      notes: ['textarea', 'ملاحظات'],
    },
    required: ['name', 'phone'],
  },

  cases: {
    table: 'cases',
    label: 'القضايا',
    singular: 'قضية',
    icon: 'folder',
    search: ['case_number', 'subject', 'court', 'venue_entity', 'opponent_name', 'poa_number'],
    order: 'opened_at DESC',
    perm: 'cases',
    fields: {
      // الترتيب هنا هو ترتيب النموذج والجدول — الأساس أولاً ثم الأتعاب
      case_number: ['text', 'رقم القضية الداخلي (تلقائي)'],
      court_case_no: ['text', 'رقم القضية في المحكمة'],
      subject: ['text', 'موضوع الدعوى'],
      type: ['select', 'نوع القضية', ['مدني', 'جزائي', 'تجاري', 'أحوال شخصية', 'إداري', 'عمالي', 'عقاري', 'تحكيم']],
      client_id: ['ref', 'الموكل', 'clients'],
      client_capacity: ['select', 'مركز الموكل في القضية', [
        'مدعي',
        'مدعى عليه',
        'مستأنف',
        'مستأنف ضده',
        'طاعن',
        'مطعون ضده',
      ]],
      opponent_name: ['text', 'اسم الخصم'],
      opponent_capacity: ['text', 'مركز الخصم في القضية'],
      status: ['select', 'الحالة', ['قيد النظر', 'مؤجلة', 'مستأنفة', 'منتهية', 'مؤرشفة']],
      venue_entity: ['text', 'الجهة / المحكمة / النيابة'],
      assigned_lawyer_id: ['ref', 'المحامي المسؤول', 'staff'],
      next_hearing: ['date', 'الجلسة القادمة'],
      opened_at: ['date', 'تاريخ الفتح'],
      // الإجراءات السابقة والجهة المنظورة أمامها القضية
      prior_actions: ['textarea', 'الإجراءات السابقة'],
      venue_type: ['select', 'الجهة المنظورة أمامها القضية', [
        ['police', 'الأمن / الشرطة'],
        ['prosecution', 'النيابة العامة'],
        ['first', 'المحكمة الابتدائية'],
        ['appeal', 'محكمة الاستئناف'],
        ['supreme', 'المحكمة العليا'],
      ]],
      venue_governorate: ['text', 'المحافظة'],
      venue_branch: ['text', 'الشعبة / الدائرة / القسم'],
      police_report_no: ['text', 'رقم محضر الشرطة'],
      police_report_at: ['date', 'تاريخ المحضر'],
      prosecution_degree: ['select', 'نوع النيابة', [
        'مكتب النائب العام',
        'نيابة الاستئناف',
        'النيابة الابتدائية العامة',
        'نيابة الأموال العامة',
        'النيابة الجزائية المتخصصة',
        'نيابة الأحداث',
        'نيابة المرور',
        'نيابة الضرائب والجمارك',
        'نيابة المخالفات',
        'النيابة الصحفية والمطبوعات',
        'النيابة العسكرية',
        'نيابة المحافظة',
        'النيابة الجزئية',
        'نيابة الصحافة والمطبوعات',
      ]],
      prosecution_case_no: ['text', 'رقم القضية بالنيابة'],
      court_type: ['select', 'نوع المحكمة الابتدائية', [
        ['عادية', 'محكمة ابتدائية عادية'],
        ['متخصصة', 'محكمة ابتدائية متخصصة'],
      ]],
      court_section: ['select', 'القسم المختص', [
        'القسم المدني',
        'قسم الأحوال الشخصية',
        'القسم الجزائي',
        'قلم التنفيذ',
        'قلم التوثيق',
        'مدني',
        'شخصي',
        'جزائي جسيم',
        'جزائي غير جسيم',
        'أموال عامة',
        'إدارية',
        'تجارية',
        'مرور',
        'أحداث',
      ]],
      court_specialized: ['select', 'المحكمة المتخصصة', [
        'المحكمة التجارية الابتدائية',
        'محكمة الأموال العامة',
        'المحكمة الجزائية المتخصصة',
        'محكمة الأحداث',
        'محكمة المرور',
        'محكمة الضرائب والجمارك',
        'محكمة المخالفات',
        'المحكمة العسكرية',
      ]],
      appeal_division: ['select', 'الشعبة الاستئنافية', [
        'المدنية الأولى',
        'المدنية الثانية',
        'الأحوال الشخصية',
        'الجزائية',
        'التجارية',
        'الأموال العامة',
        'الإدارية',
        'التنفيذ',
        'الشخصية',
      ]],
      supreme_circuit: ['select', 'دائرة المحكمة العليا', [
        'دائرة فحص الطعون',
        'الدائرة الدستورية',
        'الدائرة المدنية',
        'الدائرة الجزائية',
        'دائرة الأحوال الشخصية',
        'الدائرة التجارية',
        'الدائرة الإدارية',
        'الدائرة العسكرية',
        'الدستورية',
        'المدنية',
        'الجزائية',
        'الشخصية',
      ]],
      supreme_panel: ['select', 'هيئة الدائرة المدنية', [['', '—'], 'أ', 'ب', 'ج', 'د']],
      // الوكالة: رقم تسلسلي وتاريخ وصورة مرفقة
      poa_number: ['text', 'رقم التوكيل الداخلي (تلقائي)'],
      official_poa_no: ['text', 'رقم التوكيل الرسمي من قلم التوثيق'],
      poa_issued_at: ['date', 'تاريخ الوكالة'],
      poa_file_key: ['text', 'ملف الوكالة'],
      poa_file_name: ['text', 'اسم ملف الوكالة'],
      poa_file_mime: ['text', 'نوع ملف الوكالة'],
      poa_file_size: ['number', 'حجم ملف الوكالة'],
      // الأتعاب المتشعبة
      fee_mode: ['select', 'نوع الاتفاق المالي', [
        ['عقد مقاولة', 'عقد مقاولة (مقطوعية)'],
        ['أتعاب بالجلسة', 'أتعاب بالجلسة'],
      ]],
      fee_stage: ['select', 'المرحلة التي يشملها الاتفاق', [
        'ابتدائي',
        'استئناف',
        'عليا',
        'تنفيذ',
        'كافة المراحل',
      ]],
      fee_currency: ['select', 'العملة', [
        ['YER', 'ريال يمني'],
        ['SAR', 'ريال سعودي'],
        ['USD', 'دولار أمريكي'],
      ]],
      fee_total: ['number', 'إجمالي قيمة الاتفاق'],
      fee_paid: ['number', 'المدفوع'],
      session_fee: ['number', 'قيمة الجلسة الواحدة'],
    },
    required: ['subject', 'type', 'client_id', 'venue_type'],
  },

  hearings: {
    table: 'hearings',
    label: 'الجلسات',
    singular: 'جلسة',
    icon: 'calendar',
    search: ['decision', 'required_action', 'judge_name'],
    order: 'date DESC',
    perm: 'hearings',
    fields: {
      case_id: ['ref', 'القضية', 'cases'],
      date: ['date', 'تاريخ الجلسة'],
      time: ['text', 'الوقت'],
      status: ['select', 'الحالة', ['مجدولة', 'منعقدة', 'مؤجلة', 'ملغاة']],
      judge_name: ['text', 'القاضي'],
      circuit_name: ['text', 'الدائرة'],
      clerk_name: ['text', 'أمين السر'],
      decision: ['textarea', 'قرار الجلسة'],
      prev_decision: ['textarea', 'قرار الجلسة السابقة'],
      office_commitments: ['textarea', 'التزامات المكتب في هذه الجلسة'],
      opponent_commitments: ['textarea', 'التزامات الخصم'],
      manager_instructions: ['textarea', 'تعليمات مدير المكتب'],
      required_action: ['textarea', 'الإجراء المطلوب'],
      next_date: ['date', 'الجلسة القادمة'],
      attendees: ['text', 'الحاضرون'],
      urgent_note: ['text', 'ملاحظة عاجلة'],
    },
    required: ['case_id', 'date'],
  },

  documents: {
    table: 'case_documents',
    label: 'المستندات',
    singular: 'مستند',
    icon: 'file',
    search: ['title', 'description', 'file_name'],
    order: 'created_at DESC',
    perm: 'documents',
    fields: {
      title: ['text', 'عنوان المستند'],
      case_id: ['ref', 'القضية', 'cases'],
      category: ['select', 'التصنيف', ['لائحة', 'مذكرة', 'عقد', 'حكم', 'محضر', 'وكالة', 'إثبات', 'صورة', 'مراسلة', 'أخرى']],
      file_key: ['text', 'ملف في المخزن'],
      file_name: ['text', 'اسم الملف'],
      mime: ['text', 'نوع الملف'],
      size: ['number', 'الحجم (بايت)'],
      description: ['textarea', 'وصف'],
    },
    required: ['title', 'case_id', 'category', 'file_key'],
  },

  archive: {
    table: 'archive_documents',
    label: 'الأرشيف',
    singular: 'ملف أرشيف',
    icon: 'archive',
    search: ['title', 'archive_no', 'barcode', 'client', 'opponent', 'court'],
    order: 'added_at DESC',
    perm: 'archive',
    fields: {
      title: ['text', 'العنوان'],
      year: ['number', 'السنة'],
      type: ['select', 'نوع الملف', ['قضية منتهية', 'حكم', 'عقد', 'استشارة', 'مراسلة', 'أخرى']],
      archive_kind: ['select', 'تصنيف الأرشيف', ['أرشيف تاريخي', 'أرشيف قضايا', 'أرشيف عقود', 'أرشيف مراسلات']],
      archive_no: ['text', 'رقم الأرشيف'],
      barcode: ['text', 'الباركود'],
      category: ['text', 'التصنيف الفرعي'],
      court: ['text', 'المحكمة'],
      court_case_no: ['text', 'رقم القضية بالمحكمة'],
      degree: ['select', 'الدرجة', ['ابتدائي', 'استئناف', 'عليا']],
      judge_panel: ['text', 'هيئة القضاة'],
      client: ['text', 'الموكل'],
      opponent: ['text', 'الخصم'],
      status: ['select', 'الحالة', ['مؤرشف', 'قيد الفهرسة', 'مقيّد']],
      judgment_date: ['date', 'تاريخ الحكم'],
      judgment_summary: ['textarea', 'ملخص الحكم'],
      shelf: ['text', 'الرف'],
      pages: ['number', 'عدد الصفحات'],
      file_key: ['text', 'ملف في المخزن'],
      file_name: ['text', 'اسم الملف'],
    },
    required: ['title', 'year', 'type'],
  },

  transactions: {
    table: 'finance_transactions',
    label: 'الحركات المالية',
    singular: 'حركة',
    icon: 'cash',
    search: ['reference', 'note', 'payee', 'beneficiary', 'kind'],
    order: 'txn_date DESC',
    perm: 'finance',
    fields: {
      direction: ['select', 'الاتجاه', ['قبض', 'صرف']],
      kind: ['select', 'البند', ['أتعاب قضية', 'أتعاب استشارة', 'أتعاب اتفاقية', 'رسوم قضائية', 'مصروف إداري', 'أخرى']],
      amount: ['number', 'المبلغ'],
      currency: ['select', 'العملة', CURRENCIES],
      method: ['select', 'طريقة الدفع', ['نقدًا', 'تحويل بنكي', 'محفظة إلكترونية', 'شيك', 'عيني']],
      txn_date: ['date', 'التاريخ'],
      client_id: ['ref', 'الموكل', 'clients'],
      case_id: ['ref', 'القضية', 'cases'],
      payee: ['text', 'المستلم'],
      beneficiary: ['text', 'المستفيد'],
      reference: ['text', 'رقم السند / المرجع'],
      note: ['textarea', 'البيان'],
    },
    required: ['direction', 'kind', 'amount', 'txn_date'],
  },

  trust: {
    table: 'client_trust_transactions',
    label: 'أمانات الموكلين',
    singular: 'حركة أمانة',
    icon: 'cash',
    search: ['reference', 'note', 'beneficiary'],
    order: 'txn_date DESC',
    perm: 'finance',
    fields: {
      client_id: ['ref', 'الموكل', 'clients'],
      direction: ['select', 'الاتجاه', ['إيداع', 'صرف']],
      amount: ['number', 'المبلغ'],
      currency: ['select', 'العملة', CURRENCIES],
      method: ['select', 'طريقة الدفع', ['نقدًا', 'تحويل بنكي', 'محفظة إلكترونية', 'شيك']],
      txn_date: ['date', 'التاريخ'],
      reference: ['text', 'رقم السند / المرجع'],
      beneficiary: ['text', 'المستفيد'],
      note: ['textarea', 'البيان'],
    },
    required: ['client_id', 'direction', 'amount', 'txn_date'],
  },

  agreements: {
    table: 'finance_agreements',
    label: 'اتفاقيات الأتعاب',
    singular: 'اتفاقية',
    icon: 'receipt',
    search: ['title', 'kind', 'notes'],
    order: 'created_at DESC',
    perm: 'finance',
    fields: {
      title: ['text', 'عنوان الاتفاقية'],
      kind: ['select', 'النوع', ['أتعاب قضية', 'أتعاب استشارة', 'أتعاب سنوية']],
      billing_mode: ['select', 'طريقة الاحتساب', ['مبلغ مقطوع', 'بالجلسة', 'نسبة من المحصّل', 'شهري']],
      total_amount: ['number', 'المبلغ الإجمالي'],
      per_session_amount: ['number', 'قيمة الجلسة'],
      status: ['select', 'الحالة', ['مسودة', 'موقّعة', 'منتهية', 'ملغاة']],
      client_id: ['ref', 'الموكل', 'clients'],
      case_id: ['ref', 'القضية', 'cases'],
      notes: ['textarea', 'ملاحظات'],
    },
    required: ['title', 'kind', 'billing_mode'],
  },

  agents: {
    table: 'finance_agents',
    label: 'الوكلاء الماليون',
    singular: 'وكيل مالي',
    icon: 'users',
    search: ['name', 'phone', 'id_number', 'kind'],
    order: 'name ASC',
    perm: 'finance',
    fields: {
      name: ['text', 'اسم الوكيل'],
      phone: ['text', 'الهاتف'],
      id_number: ['text', 'رقم الهوية'],
      kind: ['select', 'النوع', ['محصّل', 'مندوب', 'محاسب خارجي']],
      commission_rate: ['number', 'نسبة العمولة %'],
      active: ['number', 'نشط (1/0)'],
      notes: ['textarea', 'ملاحظات'],
    },
    required: ['name'],
  },

  charges: {
    table: 'finance_charges',
    label: 'المستحقات',
    singular: 'مستحق',
    icon: 'receipt',
    search: ['title', 'notes'],
    order: 'created_at DESC',
    perm: 'finance',
    fields: {
      title: ['text', 'بيان المستحق'],
      amount: ['number', 'المبلغ'],
      due_date: ['date', 'تاريخ الاستحقاق'],
      client_id: ['ref', 'الموكل', 'clients'],
      case_id: ['ref', 'القضية', 'cases'],
      notes: ['textarea', 'ملاحظات'],
    },
    required: ['title'],
  },

  arbitration: {
    table: 'arbitration_cases',
    label: 'قضايا التحكيم',
    singular: 'قضية تحكيم',
    icon: 'scale',
    search: ['ref', 'title', 'subject', 'secretary'],
    order: 'opened_at DESC',
    perm: 'arbitration',
    fields: {
      ref: ['text', 'رقم الملف'],
      title: ['text', 'عنوان النزاع'],
      subject: ['text', 'موضوع التحكيم'],
      status: ['select', 'المرحلة', ['قيد الإعداد', 'قيد النظر', 'محال للخبرة', 'صدر الحكم', 'منتهي']],
      tribunal_type: ['select', 'تشكيل الهيئة', ['هيئة ثلاثية', 'محكم فرد', 'هيئة خمسية']],
      secretary: ['text', 'أمين السر'],
      opened_at: ['date', 'تاريخ الفتح'],
      deadline_months: ['number', 'مدة التحكيم (أشهر)'],
      deadline_start: ['date', 'بداية المدة'],
    },
    required: ['title', 'subject'],
  },

  estates: {
    table: 'estate_cases',
    label: 'قضايا التركات',
    singular: 'قضية تركة',
    icon: 'tree',
    search: ['ref', 'deceased_name', 'court', 'commissioners'],
    order: 'created_at DESC',
    perm: 'estates',
    fields: {
      ref: ['text', 'رقم الملف'],
      deceased_name: ['text', 'اسم المتوفى'],
      deceased_national_id: ['text', 'الرقم الوطني للمتوفى'],
      death_date: ['date', 'تاريخ الوفاة'],
      court: ['text', 'المحكمة / الجهة'],
      authority_type: ['select', 'جهة الاختصاص', ['اختيار رضائي', 'محكمة', 'تسوية ودية']],
      commissioners_mode: ['select', 'طريقة القسمة', ['قسّام فرد', 'هيئة']],
      commissioners: ['text', 'القسّامون'],
      representatives: ['text', 'الممثلون'],
      notaries: ['text', 'أمناء التوثيق'],
      engineers: ['text', 'المساحون'],
      estate_value: ['number', 'قيمة التركة'],
      debts: ['number', 'الديون'],
      status: ['select', 'الحالة', ['قيد الحصر', 'قيد القسمة', 'قسمة ودية', 'قضائي', 'قيد النظر', 'منتهي']],
      notes: ['textarea', 'ملاحظات'],
    },
    required: ['deceased_name', 'death_date'],
  },

  heirs: {
    table: 'estate_heirs',
    label: 'الورثة',
    singular: 'وارث',
    icon: 'user',
    search: ['name', 'relation', 'guardian'],
    order: 'sort_order ASC',
    perm: 'estates',
    fields: {
      estate_id: ['ref', 'ملف الميراث', 'estates'],
      name: ['text', 'اسم الوارث'],
      relation: ['select', 'صلة القرابة', RELATIONS],
      age: ['number', 'العمر'],
      status: ['select', 'الحالة', ['حي', 'متوفى', 'قاصر', 'مفقود']],
      guardian: ['text', 'الولي'],
      guardian_relation: ['text', 'صلة الولي'],
      guardian_phone: ['text', 'هاتف الولي'],
      notes: ['textarea', 'ملاحظات'],
      sort_order: ['number', 'الترتيب'],
    },
    required: ['estate_id', 'name', 'relation'],
  },

  library: {
    table: 'legal_sources',
    label: 'المكتبة القانونية',
    singular: 'مصدر',
    icon: 'book',
    search: ['reference', 'law', 'text', 'court', 'source_org'],
    order: 'created_at DESC',
    perm: 'library',
    fields: {
      kind: ['select', 'نوع المصدر', ['مادة قانونية', 'مبدأ قضائي', 'قاعدة فقهية', 'سابقة مكتب', 'نص تشريعي', 'مرجع']],
      reference: ['text', 'المرجع'],
      law: ['text', 'القانون / الجهة'],
      year: ['number', 'السنة'],
      degree: ['select', 'درجة الحكم', ['ابتدائي', 'استئناف', 'عليا']],
      court: ['text', 'المحكمة'],
      weight: ['number', 'الوزن الاستدلالي'],
      source_org: ['text', 'مصدر النص'],
      source_url: ['text', 'رابط المصدر'],
      text: ['textarea', 'النص الكامل'],
    },
    required: ['kind', 'reference', 'text'],
  },

  tasks: {
    table: 'tasks',
    label: 'المهام',
    singular: 'مهمة',
    icon: 'check',
    search: ['title', 'case_ref', 'assignee'],
    order: 'due ASC',
    perm: 'tasks',
    fields: {
      title: ['text', 'المهمة'],
      assignee: ['ref', 'المكلّف', 'staff'],
      priority: ['select', 'الأولوية', ['عادي', 'مهم', 'عاجل']],
      due: ['date', 'الاستحقاق'],
      case_ref: ['text', 'القضية'],
      done: ['select', 'الحالة', [['0', 'مفتوحة'], ['1', 'منجزة']]],
      role: ['text', 'الدور المكلّف'],
    },
    required: ['title'],
  },

  staff: {
    table: 'users',
    label: 'المحامون والفريق',
    singular: 'عضو',
    icon: 'team',
    search: ['name', 'username', 'email', 'role'],
    order: 'created_at ASC',
    perm: 'staff',
    adminOnly: true,
    fields: {
      name: ['text', 'الاسم الكامل'],
      username: ['text', 'اسم الدخول'],
      role: ['select', 'الصفة', [['admin', 'مدير المكتب'], ['lawyer', 'محامي'], ['trainee', 'متدرب'], ['clerk', 'أمين سر'], ['accountant', 'محاسب'], ['divider', 'عدل قسمة / قسّام'], ['adel', 'عدل قسمة (حساب قديم)'], ['surveyor', 'مهندس مساح'], ['appraiser', 'مهندس مثمّن']]],
      email: ['text', 'البريد'],
      password: ['password', 'كلمة المرور'],
      active: ['select', 'الحساب', [['1', 'نشط'], ['0', 'موقوف']]],
      can_delete: ['select', 'صلاحية الحذف', [['1', 'يملك الحذف'], ['0', 'لا يملك']]],
    },
    required: ['name', 'username', 'role'],
  },
};

/** مهل الطعون والاستئناف — قابلة للتعديل عند إنشاء المهلة */
export const DEADLINE_KINDS = [
  { kind: 'استئناف الحكم', days: 15, basis: 'مدة الاستئناف من تاريخ صدور الحكم أو تسليم نسخته' },
  { kind: 'الطعن بالنقض', days: 30, basis: 'مدة الطعن بالنقض من تاريخ الحكم' },
  { kind: 'اعتراض الغير / الغيابي', days: 15, basis: 'مدة الاعتراض على الحكم الغيابي' },
  { kind: 'التماس إعادة النظر', days: 15, basis: 'مدة التماس إعادة النظر' },
  { kind: 'طعن إداري', days: 60, basis: 'مدة الطعن في القرار الإداري' },
  { kind: 'مدة التحكيم', days: 180, basis: 'مدة التحكيم (ستة أشهر قابلة للتمديد)' },
  { kind: 'تنفيذ الحكم', days: 30, basis: 'مهلة التنفيذ الاختياري' },
];

/** قالب تذكير الموكل الافتراضي — المتغيرات: {client} {case_number} {court} {date} {time} {office} */
export const DEFAULT_REMINDER_TEMPLATE =
  'السيد/ة {client} المحترم/ة،\nنذكّركم بموعد جلسة القضية رقم {case_number} أمام {court} يوم {date} الساعة {time}.\nنرجو الحضور قبل الموعد بنصف ساعة ومعكم المستندات المطلوبة.\n{office}';

/** أدوار للقراءة ورفع المسودات فقط — لا تعديل نهائي ولا حذف افتراضي */
export const READONLY_ROLES = ['trainee'];

export const ROLE_LABELS = {
  admin: 'مدير المكتب',
  lawyer: 'محامي',
  trainee: 'متدرب',
  clerk: 'أمين سر',
  accountant: 'محاسب',
  divider: 'عدل قسمة / قسّام',
  adel: 'عدل قسمة (حساب قديم)',
  surveyor: 'مهندس مساح',
  appraiser: 'مهندس مثمّن',
};

/** الأدوار السبعة الرسمية بالترتيب — القائمة القديمة تبقى مقبولة للتوافق */
export const ROLE_ORDER = ['admin', 'lawyer', 'clerk', 'accountant', 'surveyor', 'appraiser', 'divider'];

/** صفة ملف التركة المقابلة لكل دور ميداني */
export const ESTATE_DUTIES = {
  surveyor: 'survey',
  appraiser: 'valuation',
  divider: 'divider',
  adel: 'divider',
  clerk: 'clerk',
};

export const ROLE_PERMS = {
  admin: ['clients', 'cases', 'hearings', 'documents', 'archive', 'finance', 'arbitration', 'estates', 'notary', 'library', 'tasks', 'staff', 'settings'],
  // البيانات المالية مقصورة على المدير والمحاسب (RBAC صارم)
  lawyer: ['clients', 'cases', 'hearings', 'documents', 'archive', 'arbitration', 'estates', 'notary', 'library', 'tasks'],
  trainee: ['clients', 'cases', 'hearings', 'documents', 'library', 'tasks'],
  accountant: ['clients', 'finance'],
  /* أمين السر: يطبع محاضر التحكيم المكلّف بها ويرفع الموقّع ومستندات الجلسة،
     ويُدير محاضر التركات؛ وإنشاء المحاضر يبقى للمكتب. */
  clerk: ['clients', 'documents', 'notary', 'archive', 'tasks', 'hearings', 'estates', 'arbitration'],
  // الميدان: يرى ملفات التركة المكلّف بها فقط (تكليف صريح في est_case_assignments)
  divider: ['estates', 'tasks'],
  adel: ['estates', 'tasks'],
  surveyor: ['estates', 'tasks'],
  appraiser: ['estates', 'tasks'],
};

/** الصفحات العشر الأساسية + الإعدادات */
export const NAV = [
  { path: '/', label: 'لوحة التحكم', icon: 'dashboard', perm: 'read', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  { path: '/clients', label: 'الموكلون', icon: 'users', perm: 'clients', personas: ['lawyer', 'mixed'] },
  { path: '/cases', label: 'القضايا عام', icon: 'folder', perm: 'cases', personas: ['lawyer', 'mixed'] },
  { path: '/hearings', label: 'الجلسات', icon: 'calendar', perm: 'hearings', personas: ['lawyer', 'arbitrator', 'mixed'] },
  { path: '/arbitration', label: 'قضايا تحكيم', icon: 'scale', perm: 'arbitration', personas: ['lawyer', 'arbitrator', 'mixed'] },
  { path: '/estates', label: 'قضايا تركات', icon: 'tree', perm: 'estates', personas: ['lawyer', 'notary', 'mixed'] },
  { path: '/minutes', label: 'محاضر الجلسات', icon: 'pen', perm: 'read', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  { path: '/notary', label: 'التوثيق والمحررات', icon: 'stamp', perm: 'notary', personas: ['notary', 'mixed'] },
  { path: '/archive', label: 'الأرشيف', icon: 'archive', perm: 'archive', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  { path: '/library', label: 'المكتبة القانونية', icon: 'book', perm: 'library', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  { path: '/news', label: 'الأخبار والتعميمات القضائية', icon: 'report', perm: 'read', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  { path: '/finance', label: 'المحاسب', icon: 'cash', perm: 'finance', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  { path: '/reports', label: 'التقارير الإدارية والمالية', icon: 'report', perm: 'finance', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  {
    path: '/secretariat',
    label: 'السكرتارية',
    icon: 'pen',
    perm: 'documents',
    personas: ['lawyer', 'mixed'],
    children: [
      { path: '/drafts', label: 'العرائض والمذكرات', icon: 'pen', perm: 'documents' },
      { path: '/documents', label: 'المستندات', icon: 'file', perm: 'documents' },
    ],
  },
  { path: '/mobile', label: 'تطبيق الجوال', icon: 'mobile', perm: 'read', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  { path: '/audit', label: 'سجل التدقيق والرقابة', icon: 'shield', perm: 'settings', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
  { path: '/settings', label: 'الإعدادات', icon: 'settings', perm: 'settings', personas: ['lawyer', 'notary', 'arbitrator', 'mixed'] },
];

/** هل يظهر قسم NAV لهذه الصفة المهنية؟ */
export function navAllowedForProfession(item, profession) {
  if (!item?.personas) return true;
  return item.personas.includes(profession);
}

/** القائمة الجانبية المكيّفة حسب الصفة — تُبقي العناصر الفرعية مع أقسامها */
export function navForProfession(profession) {
  return NAV.filter((item) => navAllowedForProfession(item, profession));
}

/** عنوان الصفحة من القائمة، بما فيها عناصر السكرتارية الفرعية */
export function navLabel(pathname) {
  for (const item of NAV) {
    if (item.path === pathname) return item.label;
    const child = (item.children || []).find((c) => c.path === pathname);
    if (child) return child.label;
  }
  /* صفحات التفاصيل الفرعية ترث عنوان قسمها (مثل /clients/:id) */
  for (const item of NAV) {
    if (item.path !== '/' && pathname.startsWith(`${item.path}/`)) return item.label;
    const child = (item.children || []).find((c) => pathname.startsWith(`${c.path}/`));
    if (child) return child.label;
  }
  return '';
}

/** خيارات قائمة مرتبطة بوحدة — تُستخدم في الواجهة لعرض التسميات العربية */
export function optionLabel(extra, value) {
  if (!Array.isArray(extra)) return value;
  for (const opt of extra) {
    if (Array.isArray(opt) && opt[0] === value) return opt[1];
  }
  return value;
}
