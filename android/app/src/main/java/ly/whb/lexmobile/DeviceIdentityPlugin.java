package ly.whb.lexmobile;

import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * هوية الجهاز للترخيص دون إنترنت.
 *
 * ANDROID_ID ثابت لهذا التطبيق على هذا الجهاز (لا يتغيّر بتحديث التطبيق)،
 * ولا يُرسل خامًا: نُجزّئه مع اسم الحزمة ونستخرج منه صيغة WHB-XXXX-… فقط.
 */
@CapacitorPlugin(name = "DeviceIdentity")
public class DeviceIdentityPlugin extends Plugin {

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("hardwareId", hardwareId());
        result.put("deviceName", deviceName());
        call.resolve(result);
    }

    private String hardwareId() {
        try {
            String androidId = Settings.Secure.getString(
                getContext().getContentResolver(),
                Settings.Secure.ANDROID_ID
            );
            if (androidId == null || androidId.isEmpty()) androidId = "missing";
            String material = "whb-lex-v1|" + getContext().getPackageName() + "|" + androidId;
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(material.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 10; i++) {
                hex.append(String.format("%02X", hash[i] & 0xff));
            }
            String raw = hex.toString();
            StringBuilder id = new StringBuilder("WHB");
            for (int i = 0; i < raw.length(); i += 4) {
                id.append('-').append(raw, i, i + 4);
            }
            return id.toString();
        } catch (Exception error) {
            return "";
        }
    }

    private String deviceName() {
        String manufacturer = clean(Build.MANUFACTURER);
        String model = clean(Build.MODEL);
        if (manufacturer.isEmpty()) return model;
        if (model.isEmpty()) return manufacturer;
        if (model.toLowerCase().startsWith(manufacturer.toLowerCase())) return model;
        return manufacturer + " " + model;
    }

    private String clean(String value) {
        return value == null ? "" : value.trim();
    }
}
