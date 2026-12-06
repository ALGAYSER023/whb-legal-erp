import type { CapacitorConfig } from '@capacitor/cli';

/**
 * تطبيق المحامي الميداني — WHB Lex Mobile
 * يبني نسخة أندرويد مستقلة من واجهة /mobile، مع تخزين محلي للبيانات.
 * يفتح التطبيق مباشرة على شاشة الدخول، ويكتشف خادم المكتب تلقائيًا
 * (عنوان ثابت وقت البناء أو مسح الشبكة المحلية أو نفق المكتب).
 */
const config: CapacitorConfig = {
  appId: 'ly.whb.lexmobile',
  appName: 'وَهْب ليكس | WHB Lex',
  webDir: 'dist',
  server: {
    // أصل الويب داخل التطبيق https://localhost — شرط لعمل الكاميرا (getUserMedia)
    // وcrypto.subtle وتخزين الجهاز.
    androidScheme: 'https',
    // لا اتصال HTTP غير مشفّر: استخدم نفق HTTPS أو شهادة TLS موثوقة.
    cleartext: false,
  },
  android: {
    // لا نسمح بتحميل موارد mixed content من HTTP.
    allowMixedContent: false,
    backgroundColor: '#0f172a',
  },
  plugins: {
    // CapacitorHttp يعترض window.fetch ويتجاوز CORS؛ نُبقيه معطّلًا ليمر كل طلب
    // عبر WebView مع عنوان الخادم المحفوظ ورؤوس CORS التي يرسلها الخادم.
    CapacitorHttp: {
      enabled: false,
    },
    Camera: {
      // الصور تُعالج محليًا لفك رمز QR، بلا حفظ في معرض الجهاز
      androidScaleToFit: false,
    },
  },
};

export default config;
