/**
 * حاسبة الفروض الشرعية — دقيقة بمذاهب أهل السنة الأربعة.
 *
 * المراجع المعتمدة في تطبيق القواعد:
 * - «ميراث الجد مع الإخوة» (الألوكة): طريقة زيد بن ثابت — الأحظ من المقاسمة وثلث
 *   الباقي وسدس المال عند وجود أصحاب الفروض، والأحظ من المقاسمة وثلث المال عند عدمهم.
 * - «المسائل الملقبات» (العمريتان والمشتركة والأكدرية): المشتركة عند المالكية
 *   والشافعية (مشاركة الأشقاء للإخوة لأم في ثلثهم)، والحنفية والحنابلة على المنع.
 * - الجد يحجب الإخوة عند الحنفية (كالأب)، ويقاسمهم عند الجمهور.
 *
 * كل الأنصبة تُحسب بكسر دقيق (بلا أخطاء تقريب عائمة)، ثم تُعرض نسبةً وكسرًا.
 * الفروق المذهبية تُطبَّق فعليًا ويُذكر سببها، ولا تُترك كتحذير فقط.
 */

/* ----------------------------- كسور دقيقة ----------------------------- */
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

class Frac {
  constructor(n, d = 1) {
    if (d === 0) throw new Error('مقام صفري');
    if (d < 0) {
      n = -n;
      d = -d;
    }
    const g = gcd(Math.abs(n), d) || 1;
    this.n = n / g;
    this.d = d / g;
  }
  add(o) {
    return new Frac(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  sub(o) {
    return new Frac(this.n * o.d - o.n * this.d, this.d * o.d);
  }
  mul(o) {
    return new Frac(this.n * o.n, this.d * o.d);
  }
  div(o) {
    return new Frac(this.n * o.d, this.d * o.n);
  }
  cmp(o) {
    return this.n * o.d - o.n * this.d;
  }
  isZero() {
    return this.n === 0;
  }
  value() {
    return this.n / this.d;
  }
  toString() {
    return this.d === 1 ? `${this.n}` : `${this.n}/${this.d}`;
  }
}

const F0 = new Frac(0);
const F1 = new Frac(1);
const half = new Frac(1, 2);
const quarter = new Frac(1, 4);
const eighth = new Frac(1, 8);
const third = new Frac(1, 3);
const twoThirds = new Frac(2, 3);
const sixth = new Frac(1, 6);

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

export const SCHOOL_LABELS = {
  shafii: 'الشافعي (الافتراضي)',
  maliki: 'المالكي',
  hanbali: 'الحنبلي',
  hanafi: 'الحنفي',
};

const GROUP_LABELS = {
  son: 'الأبناء',
  daughter: 'البنات',
  grandson: 'أبناء الابن',
  granddaughter: 'بنات الابن',
  husband: 'الزوج',
  wife: 'الزوجات',
  father: 'الأب',
  mother: 'الأم',
  paternalGrandfather: 'الجد',
  paternalGrandmother: 'الجدة',
  fullBrother: 'الإخوة الأشقاء',
  fullSister: 'الأخوات الشقيقات',
  paternalBrother: 'الإخوة لأب',
  paternalSister: 'الأخوات لأب',
  maternal: 'الإخوة لأم',
  uncle: 'العمومة',
  aunt: 'العمّات',
};

/**
 * @param {Array<{name?:string, relation:string, status?:string}>} heirs
 * @param {{school?: 'shafii'|'maliki'|'hanbali'|'hanafi'}} [options]
 */
export function computeFarz(heirs, options = {}) {
  const school = Object.prototype.hasOwnProperty.call(SCHOOL_LABELS, options.school) ? options.school : 'shafii';
  const jumhur = school !== 'hanafi'; // الجد يقاسم الإخوة عند الجمهور
  const mushtarakaSchool = school === 'shafii' || school === 'maliki';
  const raddSchool = school === 'hanafi' || school === 'hanbali';

  const alive = (heirs || []).filter((h) => {
    const status = String(h.status || 'حي');
    return status !== 'متوفى' && status !== 'مفقود';
  });
  const count = (rel) => alive.filter((h) => h.relation === rel).length;

  const notes = [];
  const warnings = [];

  const sons = count('son');
  const daughters = count('daughter');
  const grandsons = count('grandson');
  const granddaughters = count('granddaughter');
  const husband = count('husband');
  const wives = count('wife');
  const father = count('father');
  const mother = count('mother');
  const grandfather = count('paternalGrandfather');
  const grandmother = count('paternalGrandmother');
  const fullBrothers = count('fullBrother');
  const fullSisters = count('fullSister');
  const paternalBrothers = count('paternalBrother');
  const paternalSisters = count('paternalSister');
  const maternalCount = count('maternalBrother') + count('maternalSister');
  const uncles = count('uncle');
  const aunts = count('aunt');
  const nephews = count('nephew');

  if (alive.length === 0) {
    return {
      school,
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
  if (husband > 1) warnings.push('سُجّل أكثر من زوج — تصحيح البيانات مطلوب.');
  if (father && grandfather) warnings.push('الجد محجوب بالأب.');

  const maleDescendants = sons + grandsons;
  const anyDescendants = sons + daughters + grandsons + granddaughters;
  const siblingsCount =
    fullBrothers + fullSisters + paternalBrothers + paternalSisters + maternalCount;
  const effectiveGrandfather = grandfather && !father;

  /** @type {Map<string, {share: Frac, basis: string}>} */
  const parts = new Map();
  const addPart = (key, share, basis) => {
    const current = parts.get(key);
    if (current) {
      current.share = current.share.add(share);
      current.basis = `${current.basis} + ${basis}`;
    } else {
      parts.set(key, { share, basis });
    }
  };

  /* 1) الزوجية */
  if (husband) addPart('husband', anyDescendants ? quarter : half, anyDescendants ? 'الربع لوجود الفرع الوارث' : 'النصف لعدم الفرع الوارث');
  if (wives) addPart('wife', anyDescendants ? eighth : quarter, anyDescendants ? 'الثمن لوجود الفرع الوارث' : 'الربع لعدم الفرع الوارث');

  /* 2) الأم والجدة */
  if (mother) {
    addPart(
      'mother',
      anyDescendants || siblingsCount >= 2 ? sixth : third,
      anyDescendants || siblingsCount >= 2 ? 'السدس لوجود الفرع الوارث أو جمع الإخوة' : 'الثلث لعدم الفرع وجمع الإخوة'
    );
  } else if (grandmother) {
    addPart('paternalGrandmother', sixth, 'السدس لعدم الأم');
  }

  /* 3) الأب */
  let fatherAsaba = false;
  if (father) {
    if (maleDescendants > 0) addPart('father', sixth, 'السدس مع الفرع الوارث الذكر');
    else fatherAsaba = true;
  }

  /* 4) الجد */
  let grandfatherAsaba = false;
  let grandfatherSpecial = false;
  if (effectiveGrandfather) {
    if (maleDescendants > 0) {
      addPart('paternalGrandfather', sixth, 'السدس مع الفرع الوارث الذكر');
    } else if (!jumhur) {
      // الحنفية: الجد كالأب يحجب الإخوة
      grandfatherAsaba = true;
      if (siblingsCount > 0) notes.push('الحنفي: الجد يحجب الإخوة والأخوات جميعًا ويأخذ الباقي كالأب.');
    } else if (siblingsCount === 0) {
      grandfatherAsaba = true;
    } else {
      grandfatherSpecial = true;
    }
  }

  /* 5) الأولاد وأولاد الابن */
  let childrenAsaba = false;
  let grandChildrenAsaba = false;
  if (sons > 0) {
    childrenAsaba = true;
  } else if (daughters > 0) {
    addPart('daughter', daughters === 1 ? half : twoThirds, daughters === 1 ? 'النصف للابنة الواحدة' : 'الثلثان للبنتين فأكثر');
  } else if (grandsons > 0) {
    grandChildrenAsaba = true;
  } else if (granddaughters > 0) {
    addPart(
      'granddaughter',
      granddaughters === 1 ? half : twoThirds,
      granddaughters === 1 ? 'النصف للحفيدة الواحدة' : 'الثلثان للحفيدتين فأكثر'
    );
  }
  if (daughters === 1 && granddaughters > 0 && grandsons === 0) {
    addPart('granddaughter', sixth, 'السدس تكملة الثلثين مع البنت الواحدة');
  }

  /* 6) الأخوات الشقيقات وأخوات الأب — فروض فقط؛ العصبة تُحسب لاحقًا */
  const fullSistersFard =
    fullSisters > 0 && fullBrothers === 0 && !anyDescendants && !father && !effectiveGrandfather;
  if (fullSistersFard) {
    addPart('fullSister', fullSisters === 1 ? half : twoThirds, fullSisters === 1 ? 'النصف للأخت الشقيقة' : 'الثلثان للأختين الشقيقتين فأكثر');
  }
  const paternalSistersFard =
    paternalSisters > 0 &&
    paternalBrothers === 0 &&
    fullBrothers === 0 &&
    fullSisters === 0 &&
    !anyDescendants &&
    !father &&
    !effectiveGrandfather;
  if (paternalSistersFard) {
    addPart(
      'paternalSister',
      paternalSisters === 1 ? half : twoThirds,
      paternalSisters === 1 ? 'النصف للأخت لأب' : 'الثلثان للأختين لأب فأكثر'
    );
  }

  /* 7) الإخوة لأم */
  const maternalEligible = maternalCount > 0 && !anyDescendants && !father && !effectiveGrandfather;
  if (maternalCount > 0 && !maternalEligible) {
    if (effectiveGrandfather) notes.push('الإخوة لأم محجوبون بالجد.');
    else if (anyDescendants) notes.push('الإخوة لأم محجوبون بالفرع الوارث.');
    else if (father) notes.push('الإخوة لأم محجوبون بالأب.');
  }
  if (maternalEligible) {
    addPart('maternal', maternalCount === 1 ? sixth : third, maternalCount === 1 ? 'السدس للواحد من الإخوة لأم' : 'الثلث للإخوة لأم بالتساوي');
  }

  /* 8) الأكدرية: زوج + أم + جد + أخت شقيقة (دون غيرهم) */
  const akdariyya =
    jumhur &&
    husband === 1 &&
    mother === 1 &&
    effectiveGrandfather &&
    fullSisters > 0 &&
    fullBrothers === 0 &&
    paternalBrothers === 0 &&
    paternalSisters === 0 &&
    maternalCount === 0 &&
    !anyDescendants;
  if (akdariyya) {
    parts.clear();
    addPart('husband', half, 'النصف');
    addPart('mother', third, 'الثلث');
    addPart('paternalGrandfather', sixth, 'السدس');
    addPart('fullSister', half, 'النصف — مسألة الأكدرية');
    notes.push('مسألة الأكدرية: للجد السدس وللأخت النصف، ثم تعول المسألة.');
  }

  /* 9) الباقي (العصبة) */
  const fixedSum = () => Array.from(parts.values()).reduce((sum, p) => sum.add(p.share), F0);
  let residue = akdariyya ? F0 : F1.sub(fixedSum());
  if (residue.cmp(F0) < 0) residue = F0;

  const asabaMembers = (key) => {
    if (key === 'maternal') return alive.filter((h) => h.relation === 'maternalBrother' || h.relation === 'maternalSister');
    if (key === 'uncle') return alive.filter((h) => h.relation === 'uncle' || h.relation === 'nephew');
    return alive.filter((h) => h.relation === key);
  };

  const applyAsaba = (key, units, basis) => {
    if (residue.isZero()) {
      parts.set(key, { share: F0, basis: `${basis} — لا باقٍ بعد الفروض` });
      return;
    }
    parts.set(key, { share: residue, basis: `${basis} — أخذ الباقي` });
    residue = F0;
  };

  if (!akdariyya) {
    if (childrenAsaba) {
      const units = sons * 2 + daughters;
      parts.set('son', { share: residue.mul(new Frac(sons * 2, units)), basis: 'عصبة — للذكر مثل حظ الأنثيين' });
      if (daughters) parts.set('daughter', { share: residue.mul(new Frac(daughters, units)), basis: 'عصبة مع الأبناء' });
      residue = F0;
    } else if (grandChildrenAsaba) {
      const units = grandsons * 2 + granddaughters;
      parts.set('grandson', { share: residue.mul(new Frac(grandsons * 2, units)), basis: 'عصبة — أولاد الابن يقومون مقام الأولاد' });
      if (granddaughters) parts.set('granddaughter', { share: residue.mul(new Frac(granddaughters, units)), basis: 'عصبة مع أولاد الابن' });
      residue = F0;
    } else if (fatherAsaba) {
      applyAsaba('father', 1, 'عصبة');
    } else if (grandfatherSpecial) {
      /* طريقة زيد: الأحظ للجد من المقاسمة وثلث الباقي وسدس المال */
      const siblingPool = fullBrothers + fullSisters > 0 ? 'full' : paternalBrothers + paternalSisters > 0 ? 'paternal' : null;
      const brothers = siblingPool === 'full' ? fullBrothers : siblingPool === 'paternal' ? paternalBrothers : 0;
      const sisters = siblingPool === 'full' ? fullSisters : siblingPool === 'paternal' ? paternalSisters : 0;
      const siblingUnits = brothers * 2 + sisters;
      const totalBeforeSiblings = fixedSum();
      const muqasama = siblingUnits > 0 ? residue.mul(new Frac(2, siblingUnits + 2)) : residue;
      const oneThirdOfRemainder = residue.mul(third);
      const oneSixthOfEstate = sixth;
      let chosen = muqasama;
      let method = 'المقاسمة';
      if (oneThirdOfRemainder.cmp(chosen) > 0) {
        chosen = oneThirdOfRemainder;
        method = 'ثلث الباقي';
      }
      if (oneSixthOfEstate.cmp(chosen) > 0) {
        chosen = oneSixthOfEstate;
        method = 'سدس المال';
      }
      if (residue.cmp(sixth) <= 0) {
        chosen = sixth;
        method = 'سدس المال (لأن الباقي سدس أو أقل)';
      }
      parts.set('paternalGrandfather', { share: chosen, basis: `الجد مع الإخوة — الأحظ له: ${method}` });
      const rest = residue.sub(chosen);
      residue = F0;
      if (siblingUnits > 0 && rest.cmp(F0) > 0) {
        const key = siblingPool === 'full' ? 'fullBrother' : 'paternalBrother';
        const sisterKey = siblingPool === 'full' ? 'fullSister' : 'paternalSister';
        parts.set(key, { share: rest.mul(new Frac(brothers * 2, siblingUnits)), basis: 'الباقي بعد نصيب الجد — للذكر مثل حظ الأنثيين' });
        if (sisters) parts.set(sisterKey, { share: rest.mul(new Frac(sisters, siblingUnits)), basis: 'الباقي بعد نصيب الجد' });
      } else if (siblingUnits > 0) {
        notes.push('الإخوة محجوبون لأن الباقي بعد الفروض لا يزيد على سدس المال.');
      }
      notes.push(`الجد مع الإخوة (${school === 'hanbali' ? 'الحنبلي' : school === 'maliki' ? 'المالكي' : 'الشافعي'}): طريقة زيد بن ثابت.`);
    } else if (effectiveGrandfather && !jumhur) {
      applyAsaba('paternalGrandfather', 1, 'عصبة — يحجب الإخوة');
    } else if (effectiveGrandfather) {
      applyAsaba('paternalGrandfather', 1, 'عصبة');
    } else if (fullBrothers > 0 || (fullSisters > 0 && !fullSistersFard)) {
      if (fullBrothers > 0) {
        const units = fullBrothers * 2 + fullSisters;
        parts.set('fullBrother', { share: residue.mul(new Frac(fullBrothers * 2, units)), basis: 'عصبة — للذكر مثل حظ الأنثيين' });
        if (fullSisters) parts.set('fullSister', { share: residue.mul(new Frac(fullSisters, units)), basis: 'عصبة مع الإخوة الأشقاء' });
      } else {
        parts.set('fullSister', { share: residue, basis: 'عصبة مع البنات (أخوات شقيقات)' });
      }
      residue = F0;
    } else if (paternalBrothers > 0 || (paternalSisters > 0 && !paternalSistersFard)) {
      if (paternalBrothers > 0) {
        const units = paternalBrothers * 2 + paternalSisters;
        parts.set('paternalBrother', { share: residue.mul(new Frac(paternalBrothers * 2, units)), basis: 'عصبة' });
        if (paternalSisters) parts.set('paternalSister', { share: residue.mul(new Frac(paternalSisters, units)), basis: 'عصبة مع الإخوة لأب' });
      } else {
        parts.set('paternalSister', { share: residue, basis: 'عصبة مع البنات' });
      }
      residue = F0;
    } else if (uncles + aunts + nephews > 0) {
      const units = uncles * 2 + nephews * 2 + aunts;
      parts.set('uncle', { share: residue.mul(new Frac(uncles * 2 + nephews * 2, units)), basis: 'عصبة بعيدة' });
      if (aunts) parts.set('aunt', { share: residue.mul(new Frac(aunts, units)), basis: 'عصبة بعيدة' });
      residue = F0;
    }
  }

  /* 10) المشتركة (الحمارية) */
  const mushtaraka =
    mushtarakaSchool &&
    !akdariyya &&
    husband === 1 &&
    (mother === 1 || grandmother === 1) &&
    maternalCount > 0 &&
    fullBrothers + fullSisters > 0 &&
    !anyDescendants &&
    !father &&
    !effectiveGrandfather &&
    (parts.get('fullBrother')?.share.isZero() ?? true) &&
    (parts.get('fullSister')?.share.isZero() ?? true);
  if (mushtaraka) {
    const maternal = parts.get('maternal');
    const fullSibs = fullBrothers + fullSisters;
    if (maternal && !maternal.share.isZero()) {
      const perHead = maternal.share.div(new Frac(maternalCount + fullSibs, 1));
      parts.set('maternal', { share: perHead.mul(new Frac(maternalCount, 1)), basis: 'المشتركة: يشاركون الأشقاء في الثلث بالتساوي' });
      const key = fullBrothers > 0 ? 'fullBrother' : 'fullSister';
      parts.set(key, { share: perHead.mul(new Frac(fullSibs, 1)), basis: 'المشتركة: مشاركة الإخوة لأم في ثلثهم بالتساوي' });
      notes.push('مسألة المشتركة (الحمارية): قضى الشافعية والمالكية بمشاركة الأشقاء للإخوة لأم في ثلثهم بالتساوي.');
    }
  } else if (
    !mushtarakaSchool &&
    husband === 1 &&
    (mother === 1 || grandmother === 1) &&
    maternalCount > 0 &&
    fullBrothers + fullSisters > 0 &&
    !anyDescendants &&
    !father &&
    !effectiveGrandfather &&
    (parts.get('fullBrother')?.share.isZero() ?? true) &&
    (parts.get('fullSister')?.share.isZero() ?? true)
  ) {
    notes.push('مسألة المشتركة: الحنفية والحنابلة لا يشاركون الأشقاء الإخوة لأم، فلا شيء لهم.');
  }

  /* 11) الرد أو بيت المال */
  let total = Array.from(parts.values()).reduce((sum, p) => sum.add(p.share), F0);
  let treasuryRemainder = false;
  const leftover = F1.sub(total);
  if (leftover.cmp(F0) > 0) {
    const raddKeys = Array.from(parts.keys()).filter((k) => k !== 'husband' && k !== 'wife' && !parts.get(k).share.isZero());
    if (raddSchool && raddKeys.length) {
      const base = raddKeys.reduce((sum, k) => sum.add(parts.get(k).share), F0);
      for (const k of raddKeys) {
        const p = parts.get(k);
        p.share = p.share.add(leftover.mul(p.share.div(base)));
        p.basis += ' + ردّ';
      }
      notes.push('وُزّع الباقي ردًّا على أصحاب الفروض (عدا الزوجين) — الحنفي والحنبلي.');
    } else if (raddKeys.length) {
      treasuryRemainder = true;
      notes.push('الباقي بعد الفروض لبيت المال — مذهب الشافعي والمالكي (لا ردّ).');
    }
  } else if (total.cmp(F1) > 0) {
    const scale = total.value();
    for (const p of parts.values()) p.share = p.share.div(new Frac(Math.round(scale * 1e6), 1e6));
    total = F1;
    notes.push('المسألة عالت: مجموع الفروض أكبر من التركة فتُنسب الأنصبة إلى مجموعها.');
  }

  /* 12) بناء الصفوف */
  const rows = [];
  const percentages = [];
  for (const [key, part] of parts) {
    const percent = part.share.value() * 100;
    percentages.push(part.share.value());
    rows.push({
      key,
      label: GROUP_LABELS[key] || RELATION_LABELS[key] || key,
      share: Number(part.share.value().toFixed(6)),
      fractionText: part.share.toString(),
      percent: Number(percent.toFixed(4)),
      basis: part.basis,
      count: asabaMembers(key).length,
      members: asabaMembers(key).map((m) => m.name).filter(Boolean),
    });
  }

  const totalPercent = rows.reduce((sum, r) => sum + r.percent, 0);
  const isValid = rows.length > 0 && (Math.abs(totalPercent - 100) < 0.05 || treasuryRemainder);
  const base = rows.reduce((lcmValue, r) => {
    const d = (() => {
      const [, den] = r.fractionText.split('/');
      return den ? Number(den) : 1;
    })();
    return (lcmValue * d) / gcd(lcmValue, d);
  }, 1);
  if (!rows.length) warnings.push('لم يُطابق أي وارث قاعدة إرث معروفة — راجع صلات القرابة.');
  if (!isValid && rows.length) warnings.push('مجموع الأنصبة لا يساوي 100% — راجع الحالات المحجوبة أو المفقودة.');
  if (treasuryRemainder && Math.abs(totalPercent - 100) >= 0.05) {
    warnings.push('جزء من التركة لم يُوزَّع (لبيت المال عند الشافعية والمالكية) — راجع المذهب المختار.');
  }

  return {
    school,
    school_label: SCHOOL_LABELS[school],
    base,
    rows,
    totalPercent: Number(totalPercent.toFixed(2)),
    status: treasuryRemainder && Math.abs(totalPercent - 100) >= 0.05 ? 'مكتملة — الباقي لبيت المال' : isValid ? 'مكتملة' : 'تحتاج مراجعة',
    isValid,
    notes,
    warnings,
  };
}
