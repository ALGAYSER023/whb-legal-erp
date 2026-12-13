# وسيط المزامنة السحابي — WHB Lex Cloud Sync Hub

وسيط مستقل لكل مكتب، يعمل على Cloudflare Worker + D1. لا يرى أي بيانات صريحة:
كل حزمة مشفّرة على الجهاز بمفتاح مشتق من كلمة سر المكتب.

## النشر مرة واحدة

```bash
npx wrangler d1 create whb-sync
# ضع database_id الناتج في wrangler.toml
npx wrangler secret put HUB_ADMIN_SECRET
npx wrangler deploy
```

## إنشاء مكتب والحصول على رمزه

```bash
curl -X POST https://<hub-url>/v1/offices \
  -H "x-admin-secret: <HUB_ADMIN_SECRET>" \
  -H "content-type: application/json" \
  -d '{"name":"مكتب المحاماة"}'
```

يعيد `office_id` و`token`. احفظهما — الرمز لا يُعرض مرة أخرى.

## ربط الأجهزة

على لابتوب المكتب: الإعدادات ← الشبكة والوصول عن بُعد ← «المزامنة السحابية».
على الجوال: شاشة الاتصال ← «المزامنة السحابية».

ضع في كل جهاز:

- عنوان الوسيط: `https://<hub-url>`
- معرّف المكتب ورمزه من الإنشاء أعلاه
- كلمة سر تشفير واحدة للمكتب (10 أحرف على الأقل) — لا تُرسل إلى الوسيط

بعد الحفظ تعمل المزامنة في الخلفية: ترفع تغييرات الجهاز وتطبق تغييرات بقية
الأجهزة. الأحدث يفوز بمقارنة `updated_at`.
