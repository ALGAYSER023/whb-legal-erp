/**
 * الهوية التجارية الرسمية — مصدر واحد لكل الواجهات والتقارير.
 */
export const BRAND = {
  nameAr: 'وَهْب ليكس',
  nameEn: 'WHB Lex',
  full: 'وَهْب ليكس | WHB Lex',
  tagline:
    'مكتبك القانوني المتكامل.. من قاعة المحكمة إلى الأرشيف الذكي: منصة شاملة للمحامين، المحكّمين، الأمناء الشرعيين، وقسمة التركات.. مع مكتبة قانونية ذكية ترافقك أينما كنت',
  gold: '#D4AF37',
  navy: '#0F172A',
  supportText:
    'للحصول على مفتاح التفعيل أو تجديد الاشتراك السنوي، تواصل مع الدعم الفني والمبيعات على الأرقام (اتصال / واتساب): 771931327 - 738443876',
  phones: [
    { display: '771931327', tel: '+967771931327', whatsapp: '967771931327' },
    { display: '738443876', tel: '+967738443876', whatsapp: '967738443876' },
  ],
};

/** رابط واتساب برسالة تعريفية جاهزة */
export function supportWhatsApp(phone) {
  const target = BRAND.phones.find((p) => p.display === phone) || BRAND.phones[0];
  const text = encodeURIComponent(`مرحبًا، أرغب في ${BRAND.full} — مفتاح التفعيل / تجديد الاشتراك السنوي.`);
  return `https://wa.me/${target.whatsapp}?text=${text}`;
}
