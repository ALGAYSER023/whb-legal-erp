import type { CapacitorConfig } from '@capacitor/cli';

/**
 * تطبيق المحامي الميداني — WHB Lex Mobile
 * يبني نسخة أندرويد مستقلة من واجهة /mobile، مع تخزين محلي للبيانات،
 * وشاشة ربط بخادم المكتب (IP محلي أو رابط نفق) عبر الإدخال أو رمز QR.
 */
const config: CapacitorConfig = {
  appId: 'ly.whb.lexmobile',
  appName: 'وَهْب ليكس | WHB Lex',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    // خادم المكتب المحلي يعمل عبر HTTP على شبكة الواي فاي
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#0f3b33',
  },
  plugins: {
    Camera: {
      // الصور تُعالج محليًا لفك رمز QR، بلا حفظ في معرض الجهاز
      androidScaleToFit: false,
    },
  },
};

export default config;
