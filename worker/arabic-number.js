/**
 * الترقيم العربي الموحّد — أرقام عربية (٠١٢٣٤٥٦٧٨٩) بلا حروف لاتينية،
 * مع قبول إدخال الباحث بالأرقام العربية أو الهندية أو الإنجليزية.
 */

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

/** يحوّل كل رقم لاتيني في النص إلى رقم عربي مع الحفاظ على بقية النص */
export function toArabicDigits(value) {
  return String(value ?? '').replace(/[0-9]/g, (digit) => ARABIC_DIGITS[Number(digit)]);
}

/** يعيد الأرقام العربية (٠-٩) والفارسية (۰-۹) إلى أرقام لاتينية للمقارنة والحساب */
export function toLatinDigits(value) {
  return String(value ?? '')
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

/** رقم تسلسلي بصيغة عربية: السنة/التسلسل مثل ٢٠٢٦/٠٠٠١ */
export function arabicSerial(year, seq, width = 4) {
  const y = toLatinDigits(year).replace(/\D+/g, '') || '0';
  const n = Math.max(0, Number(toLatinDigits(seq)) || 0);
  return toArabicDigits(`${y}/${String(n).padStart(width, '0')}`);
}

/** رقم عربي مركّب بفاصل: مثل ح-٢٠٢٦-٠٠٠١ أو ف-٢٠٢٦-٠٠٠١ */
export function arabicTagged(tag, year, seq, width = 4) {
  const y = toLatinDigits(year).replace(/\D+/g, '') || '0';
  const n = Math.max(0, Number(toLatinDigits(seq)) || 0);
  return `${tag}-${toArabicDigits(`${y}-${String(n).padStart(width, '0')}`)}`;
}

/** أعلى رقم لاحقة مسجّل في عمود نصي — يقبل الصيغة العربية والقديمة اللاتينية */
export async function maxSerial(env, table, column, patterns) {
  const list = [...new Set((patterns || []).filter(Boolean))];
  if (!list.length) return 0;
  try {
    const rows = await env.DB.prepare(
      `SELECT "${column}" AS v FROM "${table}" WHERE ${list.map(() => `"${column}" LIKE ?`).join(' OR ')}`
    )
      .bind(...list)
      .all();
    let max = 0;
    for (const row of rows.results || []) {
      const numbers = toLatinDigits(row.v).match(/\d+/g);
      if (!numbers) continue;
      max = Math.max(max, Number(numbers[numbers.length - 1]) || 0);
    }
    return max;
  } catch {
    return 0;
  }
}

/** بادئات سنة عربية ولاتينية لاستعلام LIKE واحد */
export function yearPatterns(year) {
  const latin = toLatinDigits(year).replace(/\D+/g, '');
  return [`%${latin}%`, `%${toArabicDigits(latin)}%`];
}

/** بدائل نص البحث: الأصل، والأرقام اللاتينية، والأرقام العربية */
export function searchVariants(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return [];
  const latin = toLatinDigits(raw);
  const arabic = toArabicDigits(latin);
  return [...new Set([raw, latin, arabic])];
}
