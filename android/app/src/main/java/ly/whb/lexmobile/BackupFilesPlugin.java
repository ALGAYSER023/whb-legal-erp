package ly.whb.lexmobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;

/**
 * حفظ نسخ WHB Lex في مجلد Downloads ومشاركتها عبر تطبيقات أندرويد
 * (Telegram وGoogle Drive وغيرهما). لا يُرسل أي ملف إلى خادم.
 */
@CapacitorPlugin(
    name = "BackupFiles",
    permissions = {
        @Permission(alias = "storage", strings = { android.Manifest.permission.WRITE_EXTERNAL_STORAGE })
    }
)
public class BackupFilesPlugin extends Plugin {

    private byte[] decode(String base64) {
        return Base64.decode(String.valueOf(base64), Base64.DEFAULT);
    }

    private String safeName(String value, String fallback) {
        String name = value == null ? "" : value.replaceAll("[^\\p{L}\\p{N}._-]+", "_");
        if (name.isEmpty() || name.equals(".") || name.equals("..")) return fallback;
        return name;
    }

    @PluginMethod
    public void saveToDownloads(PluginCall call) {
        String fileName = safeName(call.getString("fileName"), "whb-backup.bin");
        String mime = call.getString("mimeType", "application/octet-stream");
        String data = call.getString("dataBase64");
        if (data == null || data.isEmpty()) {
            call.reject("لا توجد بيانات للحفظ");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
            && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storagePermission");
            return;
        }
        writeToDownloads(call, fileName, mime, data);
    }

    @PermissionCallback
    private void storagePermission(PluginCall call) {
        if (getPermissionState("storage") != PermissionState.GRANTED) {
            call.reject("امنح التطبيق صلاحية التخزين لحفظ النسخة في Downloads");
            return;
        }
        String fileName = safeName(call.getString("fileName"), "whb-backup.bin");
        String mime = call.getString("mimeType", "application/octet-stream");
        String data = call.getString("dataBase64");
        if (data == null || data.isEmpty()) {
            call.reject("لا توجد بيانات للحفظ");
            return;
        }
        writeToDownloads(call, fileName, mime, data);
    }

    private void writeToDownloads(PluginCall call, String fileName, String mime, String data) {
        byte[] bytes = decode(data);
        try {
            String location;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/WHB Lex");
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new Exception("تعذر إنشاء الملف في Downloads");
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new Exception("تعذر فتح ملف Downloads للكتابة");
                    out.write(bytes);
                    out.flush();
                }
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
                location = "Download/WHB Lex/" + fileName;
            } else {
                File dir = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    "WHB Lex"
                );
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("تعذر إنشاء مجلد النسخ");
                File file = new File(dir, fileName);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(bytes);
                    out.flush();
                }
                location = file.getAbsolutePath();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("location", location);
            ret.put("size", bytes.length);
            call.resolve(ret);
        } catch (Exception error) {
            call.reject(error.getMessage() == null ? "تعذر حفظ النسخة في Downloads" : error.getMessage());
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        JSArray files = call.getArray("files");
        if (files == null || files.length() == 0) {
            call.reject("لا توجد ملفات للمشاركة");
            return;
        }
        String title = call.getString("title", "نسخة WHB Lex الاحتياطية");
        String target = call.getString("target", "");
        try {
            ArrayList<Uri> uris = new ArrayList<>();
            File dir = new File(getContext().getCacheDir(), "shared-backups");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("تعذر تجهيز مجلد المشاركة");
            for (int i = 0; i < files.length(); i += 1) {
                JSONObject item = files.getJSONObject(i);
                String fileName = safeName(item.optString("fileName"), "whb-backup-" + i + ".bin");
                String data = item.optString("dataBase64", "");
                if (data.isEmpty()) continue;
                File file = new File(dir, fileName);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(decode(data));
                    out.flush();
                }
                uris.add(FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    file
                ));
            }
            if (uris.isEmpty()) throw new Exception("لا توجد ملفات صالحة للمشاركة");

            Intent send = new Intent(
                uris.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE
            );
            send.setType("*/*");
            send.putExtra(Intent.EXTRA_SUBJECT, title);
            send.putExtra(Intent.EXTRA_TEXT, title);
            if (uris.size() == 1) send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            if (target != null && !target.isEmpty()) {
                send.setPackage(target);
                try {
                    getActivity().startActivity(send);
                } catch (android.content.ActivityNotFoundException notInstalled) {
                    /* التطبيق المطلوب غير مثبت: افتح قائمة المشاركة بدل إفشال العملية */
                    send.setPackage(null);
                    getActivity().startActivity(Intent.createChooser(send, title));
                    JSObject fallback = new JSObject();
                    fallback.put("ok", true);
                    fallback.put("count", uris.size());
                    fallback.put("targetMissing", true);
                    call.resolve(fallback);
                    return;
                }
            } else {
                getActivity().startActivity(Intent.createChooser(send, title));
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("count", uris.size());
            call.resolve(ret);
        } catch (Exception error) {
            call.reject(error.getMessage() == null ? "تعذرت مشاركة النسخة" : error.getMessage());
        }
    }
}
