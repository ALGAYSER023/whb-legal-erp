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
    // خادم المكتب المحلي يعمل عبر HTTP على شبكة الواي فاي
    cleartext: true,
  },
  android: {
    // طلبات fetch من https://localhost إلى http://192.168.x.x تُعدّ mixed content
    allowMixedContent: true,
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
