package ly.whb.lexmobile;

import android.accounts.Account;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.GoogleAuthException;
import com.google.android.gms.auth.GoogleAuthUtil;
import com.google.android.gms.auth.UserRecoverableAuthException;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.tasks.Tasks;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * حفظ نسخ WHB Lex الاحتياطية في حساب Google Drive الخاص بالمستخدم، بلا خادم وسيط.
 *
 * - الصلاحية الوحيدة drive.file: ملفات أنشأها هذا التطبيق فقط. لا يرى التطبيق
 *   بقية ملفات المستخدم، ولا يطلب النطاق الكامل drive.
 * - رمز الوصول قصير الأجل من GoogleAuthUtil ويُجدَّد تلقائيًا؛ لا كلمة سر Google
 *   ولا رمز دائم يُحفظ في التطبيق.
 * - الرفع resumable في طلب واحد. البيانات تمرّ عبر جسر WebView بصيغة base64،
 *   لذلك سقف الحجم 64 م.ب للملف الواحد (الحد الحقيقي هو ذاكرة الجهاز).
 *
 * ملاحظة: Google صنّفت GoogleSignIn SDK قديمًا لصالح Credential Manager، لكن
 * Credential Manager يعيد رمز هوية لا رمز وصول، ويحتاج خادمًا لتبديله. لا خادم
 * هنا، لذلك نستخدم GoogleAuthUtil للحصول على رمز وصول مباشر.
 */
@CapacitorPlugin(name = "DriveBackup")
public class DriveBackupPlugin extends Plugin {

    private static final String DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
    private static final String OAUTH_SCOPE = "oauth2:" + DRIVE_SCOPE;
    private static final String FOLDER_NAME = "WHB Lex";
    private static final String FOLDER_MIME = "application/vnd.google-apps.folder";
    private static final String API = "https://www.googleapis.com/drive/v3";
    private static final String UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
    private static final long MAX_TRANSFER_BYTES = 64L * 1024L * 1024L;
    private static final String MAX_TRANSFER_LABEL = "64 م.ب";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
        super.handleOnDestroy();
    }

    // ---------------------------------------------------------------- الحساب

    private GoogleSignInClient client() {
        GoogleSignInOptions options = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestEmail()
            .requestScopes(new Scope(DRIVE_SCOPE))
            .build();
        return GoogleSignIn.getClient(getContext(), options);
    }

    private GoogleSignInAccount account() {
        return GoogleSignIn.getLastSignedInAccount(getContext());
    }

    /** الحساب يُعدّ مربوطًا فقط إذا منح المستخدم صلاحية Drive. */
    private static boolean ready(GoogleSignInAccount account) {
        if (account == null) return false;
        Set<Scope> granted = account.getGrantedScopes();
        return granted != null && granted.contains(new Scope(DRIVE_SCOPE));
    }

    private static JSObject accountPayload(GoogleSignInAccount account) {
        JSObject ret = new JSObject();
        boolean signedIn = ready(account);
        ret.put("signedIn", signedIn);
        if (signedIn) ret.put("email", account.getEmail());
        return ret;
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(accountPayload(account()));
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        GoogleSignInAccount current = account();
        if (ready(current)) {
            call.resolve(accountPayload(current));
            return;
        }
        if (current == null) {
            launchSignIn(call);
            return;
        }
        /* جلسة قديمة بلا صلاحية Drive: تُمسح أولًا، ولا تُفتح شاشة الموافقة
           إلا بعد انتهاء مهمة GoogleSignIn فعلًا. */
        client().signOut().addOnCompleteListener(task -> launchSignIn(call));
    }

    /** يفتح شاشة اختيار الحساب والموافقة على صلاحية Drive. */
    private void launchSignIn(PluginCall call) {
        try {
            startActivityForResult(call, client().getSignInIntent(), "handleSignIn");
        } catch (Exception error) {
            call.reject("تعذر فتح شاشة تسجيل الدخول إلى Google: " + error.getMessage());
        }
    }

    @ActivityCallback
    private void handleSignIn(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result == null ? null : result.getData();
        if (data == null) {
            call.reject("أُلغي تسجيل الدخول");
            return;
        }
        try {
            GoogleSignInAccount account = GoogleSignIn
                .getSignedInAccountFromIntent(data)
                .getResult(ApiException.class);
            if (!ready(account)) {
                call.reject("لم تُمنح صلاحية Google Drive — أعد المحاولة واضغط «السماح»");
                return;
            }
            call.resolve(accountPayload(account));
        } catch (ApiException error) {
            call.reject(signInMessage(error.getStatusCode()));
        }
    }

    private static String signInMessage(int code) {
        switch (code) {
            case 12501:
                return "أُلغي تسجيل الدخول";
            case 12500:
                return "فشل تسجيل الدخول — بصمة SHA-1 لهذه النسخة غير مسجّلة في Google Cloud";
            case 7:
                return "لا يوجد اتصال بالإنترنت";
            default:
                return "تعذر تسجيل الدخول إلى Google (رمز " + code + ")";
        }
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        worker.execute(() -> {
            /* الرمز قصير الأجل يُقرأ ويُبطَل قبل مسح الجلسة، وإلا صار الحساب مجهولًا. */
            GoogleSignInAccount current = account();
            if (current != null && current.getEmail() != null && ready(current)) {
                try {
                    GoogleAuthUtil.clearToken(
                        getContext(),
                        GoogleAuthUtil.getToken(
                            getContext(),
                            new Account(current.getEmail(), "com.google"),
                            OAUTH_SCOPE
                        )
                    );
                } catch (Exception ignored) {
                    // لا رمز مخزّن لإبطاله.
                }
            }
            try {
                /* لا يُرد على الواجهة قبل انتهاء مسح الجلسة فعلًا. */
                Tasks.await(client().signOut());
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception error) {
                call.reject(message(error, "تعذر فصل حساب Google Drive"));
            }
        });
    }

    /** رمز وصول قصير الأجل لحساب التطبيق الحالي. */
    private String accessToken() throws Exception {
        GoogleSignInAccount account = account();
        if (account == null || account.getEmail() == null) {
            throw new IllegalStateException("اربط حساب Google Drive أولًا");
        }
        try {
            return GoogleAuthUtil.getToken(
                getContext(),
                new Account(account.getEmail(), "com.google"),
                OAUTH_SCOPE
            );
        } catch (UserRecoverableAuthException needsConsent) {
            throw new IllegalStateException(
                "انتهت صلاحية الوصول إلى Drive — اضغط «فصل الحساب» ثم «ربط حساب Google Drive»"
            );
        } catch (GoogleAuthException failure) {
            throw new IllegalStateException("تعذر الحصول على صلاحية Google Drive");
        }
    }

    // ---------------------------------------------------------------- HTTP

    private HttpURLConnection open(String method, String url, String token, String... headers)
        throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setRequestMethod(method);
        connection.setRequestProperty("Authorization", "Bearer " + token);
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(120_000);
        for (int i = 0; i + 1 < headers.length; i += 2) {
            connection.setRequestProperty(headers[i], headers[i + 1]);
        }
        return connection;
    }

    private static void sendJson(HttpURLConnection connection, JSONObject body) throws Exception {
        byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
        connection.setDoOutput(true);
        connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        connection.setFixedLengthStreamingMode(payload.length);
        try (OutputStream out = connection.getOutputStream()) {
            out.write(payload);
        }
    }

    /** يقرأ الرد ويغلق الاتصال، ويحوّل رمز الخطأ إلى استثناء مفهوم. */
    private String finish(HttpURLConnection connection, String token) throws Exception {
        int code = connection.getResponseCode();
        String text = readText(
            code >= 200 && code < 300 ? connection.getInputStream() : connection.getErrorStream()
        );
        connection.disconnect();
        if (code < 200 || code >= 300) {
            if (code == 401) GoogleAuthUtil.clearToken(getContext(), token);
            throw new Exception(errorMessage(code, text));
        }
        return text.isEmpty() ? "{}" : text;
    }

    private JSONObject jsonRequest(String method, String url, String token, JSONObject body)
        throws Exception {
        HttpURLConnection connection = open(method, url, token);
        if (body != null) sendJson(connection, body);
        return new JSONObject(finish(connection, token));
    }

    private static String errorMessage(int code, String body) {
        try {
            JSONObject error = new JSONObject(body == null ? "" : body).optJSONObject("error");
            String message = error == null ? null : error.optString("message", null);
            if (message != null && !message.isEmpty()) return "Drive: " + message;
        } catch (Exception ignored) {
            // ليس JSON.
        }
        return "رفض Drive الطلب (رمز " + code + ")";
    }

    private static String readText(InputStream stream) throws Exception {
        if (stream == null) return "";
        try (InputStream input = stream) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int read;
            while ((read = input.read(chunk)) != -1) buffer.write(chunk, 0, read);
            return buffer.toString("UTF-8");
        }
    }

    // ---------------------------------------------------------------- Drive

    private static String safeName(String value, String fallback) {
        String name = value == null ? "" : value.replaceAll("[^\\p{L}\\p{N}._-]+", "_");
        if (name.isEmpty() || name.equals(".") || name.equals("..")) return fallback;
        return name;
    }

    /** مجلد WHB Lex إن وُجد، وإلا يُنشأ. فشل إنشائه لا يمنع الرفع إلى الجذر. */
    private String ensureFolder(String token) {
        try {
            String query = "mimeType = '" + FOLDER_MIME + "' and name = '" + FOLDER_NAME
                + "' and trashed = false";
            String url = Uri.parse(API + "/files").buildUpon()
                .appendQueryParameter("q", query)
                .appendQueryParameter("fields", "files(id)")
                .appendQueryParameter("pageSize", "1")
                .build()
                .toString();
            JSONArray files = jsonRequest("GET", url, token, null).optJSONArray("files");
            if (files != null && files.length() > 0) {
                return files.getJSONObject(0).optString("id", null);
            }
            JSONObject metadata = new JSONObject();
            metadata.put("name", FOLDER_NAME);
            metadata.put("mimeType", FOLDER_MIME);
            return jsonRequest("POST", API + "/files?fields=id", token, metadata)
                .optString("id", null);
        } catch (Exception ignored) {
            return null;
        }
    }

    @PluginMethod
    public void upload(PluginCall call) {
        String fileName = safeName(call.getString("fileName"), "whb-backup.bin");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String data = call.getString("dataBase64");
        if (data == null || data.isEmpty()) {
            call.reject("لا توجد بيانات للرفع");
            return;
        }
        worker.execute(() -> {
            try {
                byte[] bytes = Base64.decode(data, Base64.DEFAULT);
                if (bytes.length == 0) throw new Exception("بيانات الملف فارغة");
                checkSize(bytes.length);
                String token = accessToken();
                JSObject ret = uploadFile(token, bytes, fileName, mimeType, ensureFolder(token));
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception error) {
                call.reject(message(error, "تعذر رفع النسخة إلى Google Drive"));
            }
        });
    }

    private static void checkSize(long bytes) throws Exception {
        if (bytes > MAX_TRANSFER_BYTES) {
            throw new Exception(
                "حجم الملف أكبر من " + MAX_TRANSFER_LABEL
                    + " — صدّره إلى Downloads ثم ارفعه من موقع Drive"
            );
        }
    }

    /** جلسة رفع resumable واحدة، ثم إرسال الملف كاملًا. */
    private JSObject uploadFile(
        String token,
        byte[] bytes,
        String fileName,
        String mimeType,
        String folderId
    ) throws Exception {
        JSONObject metadata = new JSONObject();
        metadata.put("name", fileName);
        if (folderId != null && !folderId.isEmpty()) {
            metadata.put("parents", new JSONArray().put(folderId));
        }

        HttpURLConnection init = open(
            "POST",
            UPLOAD_API + "/files?uploadType=resumable&fields=id,name,size,createdTime",
            token,
            "X-Upload-Content-Type", mimeType,
            "X-Upload-Content-Length", String.valueOf(bytes.length)
        );
        sendJson(init, metadata);
        String sessionUrl = init.getHeaderField("Location");
        finish(init, token);
        if (sessionUrl == null) {
            throw new Exception("لم يمنح Drive رابط رفع — أعد المحاولة");
        }

        HttpURLConnection put = open("PUT", sessionUrl, token, "Content-Type", mimeType);
        put.setDoOutput(true);
        put.setFixedLengthStreamingMode(bytes.length);
        try (OutputStream out = put.getOutputStream()) {
            out.write(bytes);
            out.flush();
        }
        JSONObject uploaded = new JSONObject(finish(put, token));

        /* لا نعلن نجاح الرفع إلا إذا طابق حجم Drive حجم الملف المحلي. */
        String fileId = uploaded.optString("id");
        long remoteSize = uploaded.optLong("size", 0L);
        /* بعض ردود Drive لا تحمل size — يُقرأ من بيانات الملف الوصفية قبل الحكم بالفشل. */
        if (remoteSize <= 0 && !fileId.isEmpty()) {
            JSONObject info = jsonRequest(
                "GET",
                API + "/files/" + Uri.encode(fileId) + "?fields=id,size",
                token,
                null
            );
            remoteSize = info.optLong("size", 0L);
        }
        if (remoteSize <= 0) {
            throw new Exception(
                "لم يُرجع Drive حجم النسخة — تعذر التأكد أن الملف كامل (المحلي "
                    + bytes.length + " بايت). أعد المحاولة ولا تعتمد هذه النسخة."
            );
        }
        if (remoteSize != bytes.length) {
            throw new Exception(
                "النسخة ناقصة على Drive — الحجم على Drive " + remoteSize
                    + " بايت والمحلي " + bytes.length + " بايت. أعد الرفع ولا تحفظ هذه النسخة كنسخة سليمة."
            );
        }

        JSObject ret = new JSObject();
        ret.put("id", fileId);
        ret.put("name", uploaded.optString("name", fileName));
        ret.put("size", remoteSize);
        ret.put("createdTime", uploaded.optString("createdTime"));
        return ret;
    }

    @PluginMethod
    public void list(PluginCall call) {
        worker.execute(() -> {
            try {
                String token = accessToken();
                String query =
                    "trashed = false and (name contains '.whbbackup' or name contains '.zip' or name contains '.whbenc')";
                String url = Uri.parse(API + "/files").buildUpon()
                    .appendQueryParameter("q", query)
                    .appendQueryParameter("fields", "files(id,name,size,createdTime,mimeType)")
                    .appendQueryParameter("orderBy", "createdTime desc")
                    .appendQueryParameter("pageSize", "50")
                    .appendQueryParameter("spaces", "drive")
                    .build()
                    .toString();
                JSONArray files = jsonRequest("GET", url, token, null).optJSONArray("files");
                JSArray list = new JSArray();
                for (int i = 0; files != null && i < files.length(); i += 1) {
                    JSONObject item = files.getJSONObject(i);
                    JSObject entry = new JSObject();
                    entry.put("id", item.optString("id"));
                    entry.put("name", item.optString("name"));
                    entry.put("size", item.optLong("size", 0));
                    entry.put("createdTime", item.optString("createdTime"));
                    list.put(entry);
                }
                JSObject ret = new JSObject();
                ret.put("files", list);
                call.resolve(ret);
            } catch (Exception error) {
                call.reject(message(error, "تعذر قراءة ملفات Drive"));
            }
        });
    }

    @PluginMethod
    public void download(PluginCall call) {
        String fileId = call.getString("fileId");
        if (fileId == null || fileId.isEmpty()) {
            call.reject("معرّف الملف مطلوب");
            return;
        }
        worker.execute(() -> {
            try {
                String token = accessToken();
                String encodedId = Uri.encode(fileId);
                JSONObject meta = jsonRequest(
                    "GET",
                    API + "/files/" + encodedId + "?fields=name,mimeType,size",
                    token,
                    null
                );
                String name = safeName(meta.optString("name"), "whb-backup.bin");
                String mime = meta.optString("mimeType", "application/octet-stream");
                checkSize(meta.optLong("size", 0));

                HttpURLConnection connection = open(
                    "GET",
                    API + "/files/" + encodedId + "?alt=media",
                    token
                );
                int code = connection.getResponseCode();
                if (code < 200 || code >= 300) {
                    String body = readText(connection.getErrorStream());
                    connection.disconnect();
                    if (code == 401) GoogleAuthUtil.clearToken(getContext(), token);
                    throw new Exception(errorMessage(code, body));
                }
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                try (InputStream input = connection.getInputStream()) {
                    byte[] chunk = new byte[64 * 1024];
                    int read;
                    while ((read = input.read(chunk)) != -1) {
                        buffer.write(chunk, 0, read);
                        checkSize(buffer.size());
                    }
                }
                connection.disconnect();
                byte[] bytes = buffer.toByteArray();
                JSObject ret = new JSObject();
                ret.put("fileName", name);
                ret.put("mimeType", mime);
                ret.put("size", bytes.length);
                ret.put("dataBase64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                call.resolve(ret);
            } catch (Exception error) {
                call.reject(message(error, "تعذر تنزيل الملف من Google Drive"));
            }
        });
    }

    private static String message(Exception error, String fallback) {
        String text = error.getMessage();
        return text == null || text.isEmpty() ? fallback : text;
    }
}
