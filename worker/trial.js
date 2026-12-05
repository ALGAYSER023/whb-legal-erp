/**
 * النسخة التجريبية المجانية: 8 قضايا مهما كان نوعها.
 * البوابة مشتركة بين الخادم المحلي (Electron) ومحرّك أندرويد، وتُفرض في
 * الـAPI قبل الإدراج حتى لا تجاوزها الواجهة. قراءة القضايا السابقة تبقى
 * متاحة دائمًا، وكذلك النسخ الاحتياطي والطباعة.
 */
export const FREE_TRIAL_CASES = 8;

export async function trialCaseCount(env) {
  try {
    const row = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM cases) + (SELECT COUNT(*) FROM arb_cases) + (SELECT COUNT(*) FROM est_cases) + (SELECT COUNT(*) FROM notary_docs) AS n`
    ).first();
    return Math.max(0, Number(row?.n) || 0);
  } catch {
    return 0;
  }
}

/** يعيد Response جاهزًا عند بلوغ الحد، أو null للسماح */
export async function trialGate(env) {
  const limit = Number(env?.LICENSE?.trial_limit) || 0;
  if (!env?.LICENSE?.trial || !limit) return null;
  const used = await trialCaseCount(env);
  if (used < limit) return null;
  return Response.json(
    {
      error: `انتهت القضايا والمحررات المجانية (${limit}) في النسخة التجريبية — فعّل النسخة الكاملة مدى الحياة لإضافة قضايا أو محررات جديدة. السجلات الحالية متاحة للاطلاع والنسخ الاحتياطي.`,
      code: 'TRIAL_LIMIT',
      trial: { limit, used, left: 0 },
    },
    { status: 403 }
  );
}
