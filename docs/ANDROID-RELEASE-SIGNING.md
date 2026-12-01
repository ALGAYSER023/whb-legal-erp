# توقيع إصدار Android — وّهْب ليكس | WHB Lex

هذا الدليل يشرح كيف يُنشأ مفتاح إصدار Android (keystore) وكيف يُحفظ ويُربط بأسرار المستودع،
حتى يُنتج البناء في GitHub Actions ملف **APK موقّعًا** جاهزًا للتوزيع أو للرفع على Google Play.

> القاعدة الذهبية: ملف الـkeystore وكلمتا السر **لا يُودَعان في git أبدًا**. فقدان المفتاح يعني
> أنك لن تستطيع إصدار تحديث لنفس التطبيق (`ly.whb.lexmobile`) بعد اليوم، لأن Android يرفض
> تحديثًا موقّعًا بمفتاح مختلف.

---

## 1) ما يحتاجه البناء

| المتطلب | القيمة في المشروع |
|---|---|
| معرّف التطبيق | `ly.whb.lexmobile` (في `android/app/build.gradle`) |
| الحد الأدنى | Android 7.0 (API 24) |
| Java | JDK 21 (في الـworkflow) |
| Gradle | عبر `android/gradlew` |
| نوع الملف | APK إصدار موقّع (`assembleRelease`) |

بناء الإصدار يقرأ أربع خصائص Gradle:

- `WHB_RELEASE_STORE_FILE`
- `WHB_RELEASE_STORE_PASSWORD`
- `WHB_RELEASE_KEY_ALIAS`
- `WHB_RELEASE_KEY_PASSWORD`

وفي الـworkflow تُمرَّر من الأسرار عبر متغيرات `ORG_GRADLE_PROJECT_*`. إذا غابت أي واحدة منها
يفشل `assembleRelease` برسالة صريحة بدل إنتاج APK غير موقّع.

---

## 2) إنشاء الـkeystore مرة واحدة

على جهاز موثوق (ليس على الخادم) وبعد تثبيت JDK:

```bash
keytool -genkeypair \
  -keystore whb-release.jks \
  -alias whb-upload \
  -keyalg RSA -keysize 4096 -sigalg SHA256withRSA \
  -validity 10000 \
  -storetype JKS \
  -dname "CN=WHB Lex, OU=Mobile, O=WHB Legal, L=Sanaa, C=YE"
```

- `-alias whb-upload` هو الاسم الذي ستضعه في السر `ANDROID_KEY_ALIAS` (يمكن تغييره، لكن ثبّته).
- `-validity 10000` ≈ 27 سنة. **لا تجعل الصلاحية قصيرة**: لا يمكن تجديد شهادة تطبيق منشور.
- سيسألك keytool عن كلمة سر المخزن (`storepass`) وكلمة سر المفتاح (`keypass`).
  استخدم كلمتين قويتين ومختلفتين، واحفظهما في مدير كلمات مرور.
- `-storetype JKS` مقبول لـAPK؛ إن استخدمت PKCS12 (الافتراضي في JDK الحديث) فالأمر نفسه
  يعمل، وتصبح كلمة سر المفتاح هي نفس كلمة سر المخزن — عندها اجعل السرّين متطابقين.

### التحقق من البصمة

```bash
keytool -list -v -keystore whb-release.jks -alias whb-upload
```

خذ سطر `SHA256:` (بصيغة `AA:BB:...`) — هذه هي قيمة السر `ANDROID_CERT_SHA256`.
الـworkflow يزيل النقط والمسافات ويقارنها ببصمة الـAPK الناتج، ويفشل إن اختلفت.

---

## 3) حفظ المفتاح والنسخ الاحتياطي

1. احتفظ بالملف `whb-release.jks` في مكانين مشفّرين على الأقل (قرص مشفّر + نسخة خارجية مشفّرة
   مثل `age`/`gpg` أو خزنة سحابية خاصة). لا ترسله بالبريد أو واتساب.
2. سجّل في مدير كلمات المرور: كلمة سر المخزن، كلمة سر المفتاح، الاسم المستعار، وبصمة SHA-256.
3. لا تضع الملف داخل المستودع: `.gitignore` يستثني `/android/app/whb-release.jks` و`*.jks`
   و`*.keystore`، لكن هذا احتياط لا يُغني عن الحذر.
4. عند تسليم الملف لعميل، استخدم قناة مشفّرة، ووثّق من استلمه ومتى.

> إن كنت ستنشر على Google Play، فعّل **Play App Signing**: مفتاح الرفع (هذا الـkeystore) يوقّع
> الحزمة المرفوعة، ومفتاح التوقيع النهائي يبقى عند Google. هذا يحمي التطبيق إن فُقد مفتاح الرفع
> (يمكن طلب إعادة تعيينه)، لكنه لا يُغني عن حفظ الملف.

---

## 4) تحويل الـkeystore إلى base64

السر `ANDROID_KEYSTORE_BASE64` يجب أن يحتوي الملف كاملًا بترميز base64 **بلا فواصل أسطر**.

Linux:

```bash
base64 -w0 whb-release.jks > whb-release.jks.b64
```

macOS:

```bash
base64 -i whb-release.jks | tr -d '\n' > whb-release.jks.b64
```

PowerShell (ويندوز):

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("whb-release.jks")) | Set-Clipboard
```

انسخ المحتوى إلى السر مباشرة. لا تحفظ نسخة `.b64` داخل المشروع، واحذفها بعد الرفع.

---

## 5) إضافة الأسرار إلى المستودع

GitHub → المستودع → **Settings → Secrets and variables → Actions → New repository secret**.
أضف الخمسة كلها بنفس الأسماء:

| السر | القيمة |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | محتوى الملف بعد ترميز base64 (سطر واحد) |
| `ANDROID_KEYSTORE_PASSWORD` | كلمة سر المخزن |
| `ANDROID_KEY_ALIAS` | `whb-upload` (أو الاسم الذي اخترته) |
| `ANDROID_KEY_PASSWORD` | كلمة سر المفتاح |
| `ANDROID_CERT_SHA256` | بصمة SHA-256 للشهادة من `keytool -list -v` |

بعد الحفظ لا يمكن قراءة قيم الأسرار مرة أخرى — يمكن استبدالها فقط. لذلك احفظ الأصل في خزنتك.
قيم الأسرار لا تظهر في سجلات الـworkflow، والملف المستخرج يُحذف في نهاية كل بناء
(`حذف مفتاح التوقيع من مساحة العمل` بشرط `always()`).

---

## 6) متى يُبنى APK موقّع؟

في `.github/workflows/build-apk.yml`:

| الحدث | الناتج |
|---|---|
| دفع وسم `v*` (مثل `v1.2.0`) | APK موقّع + نشره في GitHub Release مع `SHA256SUMS.txt` |
| تشغيل يدوي `workflow_dispatch` بـ`release` | APK موقّع كمُخرَج (Artifact) |
| دفع إلى `main` | APK **debug** غير موقّع بمفتاح الإصدار (لا يحتاج أسرارًا) |

الخطوات الأمنية في الـworkflow قبل البناء:

1. التأكد من وجود الأسرار الخمسة (يفشل في ثوانٍ بدل انتظار البناء).
2. فكّ ترميز الـkeystore والتأكد أن الملف غير فارغ.
3. `keytool -list` للتأكد أن كلمة سر المخزن والاسم المستعار صحيحان.
4. بعد البناء: `apksigner verify --min-sdk-version 24` ثم مقارنة بصمة الشهادة
   بـ`ANDROID_CERT_SHA256` — أي اختلاف يفشل الـworkflow.
5. حذف الـkeystore من مساحة العمل مهما كانت نتيجة البناء.

`versionCode` يأتي من رقم تشغيل الـworkflow (`GITHUB_RUN_NUMBER`) و`versionName` من الوسم
أو من `package.json`، فلا حاجة لتعديلهما يدويًا.

---

## 7) بناء موقّع محليًا (اختياري)

```bash
cd android
./gradlew assembleRelease \
  -PWHB_RELEASE_STORE_FILE="$PWD/app/whb-release.jks" \
  -PWHB_RELEASE_STORE_PASSWORD='كلمة-سر-المخزن' \
  -PWHB_RELEASE_KEY_ALIAS=whb-upload \
  -PWHB_RELEASE_KEY_PASSWORD='كلمة-سر-المفتاح' \
  -PWHB_VERSION_CODE=42 \
  -PWHB_VERSION_NAME=1.2.0
```

لا تنفّذ هذا على جهاز مشترك. وللتحقق:

```bash
"$ANDROID_HOME"/build-tools/36.0.0/apksigner verify --verbose --print-certs \
  app/build/outputs/apk/release/app-release.apk
```

---

## 8) استكشاف الأخطاء

| الرسالة | السبب والحل |
|---|---|
| `السر ANDROID_KEYSTORE_BASE64 غير مضبوط` | أضف الأسرار الخمسة في إعدادات المستودع |
| `لا يحتوي ملف keystore صالحًا (الملف الناتج فارغ)` | الترميز يحتوي فواصل أسطر أو لم يُنسخ كاملًا؛ أعد `base64 -w0` |
| `تعذّر فتح الـkeystore بالاسم المستعار ...` | كلمة سر المخزن أو الاسم المستعار غير مطابق؛ تحقق بـ`keytool -list` |
| `توقيع الإصدار غير مضبوط. الخصائص الناقصة: ...` | بناء محلي لـ`assembleRelease` بلا خصائص Gradle؛ مرّر الأربع أو استخدم الـworkflow |
| `بصمة الشهادة لا تطابق ANDROID_CERT_SHA256` | الـkeystore ليس المفتاح المقصود، أو البصمة قديمة؛ حدّث السر من `keytool -list -v` |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` على الجهاز | نسخة مثبتة قديمة بمفتاح debug؛ أزل التطبيق ثم ثبّت الموقّع |
| رفض Google Play: `versionCode already used` | ارفع `versionCode`؛ في الـworkflow يزيد تلقائيًا مع كل تشغيل |

---

## 9) تدوير المفتاح أو تغييره

- **قبل النشر الأول:** يمكنك حذف الـkeystore وإنشاء غيره وتحديث الأسرار الخمسة.
- **بعد النشر على Google Play بمفتاح الرفع:** يمكن طلب إعادة تعيين مفتاح الرفع من Play Console
  (مع Play App Signing) دون فقدان التطبيق.
- **بعد توزيع APK مباشرةً خارج Play:** لا يمكن تغيير المفتاح لتحديث نفس التطبيق. عندها يلزم
  معرّف تطبيق جديد (`applicationId`) أو توزيع التطبيق كمشروع منفصل.
