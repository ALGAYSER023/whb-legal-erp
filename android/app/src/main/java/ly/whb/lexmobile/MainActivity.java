package ly.whb.lexmobile;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

/**
 * يستقبل رابط الدعوة whblex://login?config=… من واتساب ويمرره لواجهة الويب
 * كحدث، فتحفظ الواجهة عنوان خادم المكتب وصلاحيات الدور بصمت قبل شاشة الدخول.
 */
public class MainActivity extends BridgeActivity {

    private String pendingLink;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceIdentityPlugin.class);
        registerPlugin(BiometricLockPlugin.class);
        registerPlugin(BackupFilesPlugin.class);
        registerPlugin(SecureStoragePlugin.class);
        registerPlugin(DriveBackupPlugin.class);
        registerPlugin(PrintDocumentPlugin.class);
        super.onCreate(savedInstanceState);
        pendingLink = inviteLink(getIntent());
        if (pendingLink != null) scheduleDeliver(pendingLink);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String link = inviteLink(intent);
        if (link != null) {
            pendingLink = link;
            deliver(link);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (pendingLink != null) scheduleDeliver(pendingLink);
    }

    private String inviteLink(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        String data = intent.getData().toString();
        return data.startsWith("whblex://") ? data : null;
    }

    /** الصفحة قد تكون قيد التحميل عند الإطلاق — نؤجل التسليم قليلًا ثم يعيد onResume المحاولة. */
    private void scheduleDeliver(final String link) {
        new Handler(Looper.getMainLooper()).postDelayed(() -> deliver(link), 1200);
    }

    private void deliver(String link) {
        try {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            String quoted = JSONObject.quote(link);
            String js =
                "window.__WHB_DEEP_LINK__=" + quoted + ";"
                    + "window.dispatchEvent(new CustomEvent('whblex:deeplink',{detail:{url:" + quoted + "}}));";
            getBridge().getWebView().evaluateJavascript(js, null);
            pendingLink = null;
        } catch (Exception ignored) {
            // تبقى المحاولة في onResume التالي
        }
    }
}
