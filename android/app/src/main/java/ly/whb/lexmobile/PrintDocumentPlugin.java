package ly.whb.lexmobile;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * طباعة محضر HTML من داخل التطبيق عبر نظام أندرويد.
 * تظهر نافذة الطباعة الرسمية، ومنها «حفظ كملف PDF» أو الطباعة على طابعة،
 * بلا فتح المتصفح ولا خادم خارجي — تعمل في المكتب المستقل دون إنترنت.
 */
@CapacitorPlugin(name = "PrintDocument")
public class PrintDocumentPlugin extends Plugin {

    private WebView printView;

    @Override
    protected void handleOnDestroy() {
        destroyView();
        super.handleOnDestroy();
    }

    private void destroyView() {
        try {
            if (printView != null) printView.destroy();
        } catch (Exception ignored) {
            // لا شيء لإغلاقه
        }
        printView = null;
    }

    @PluginMethod
    public void print(PluginCall call) {
        final String html = call.getString("html");
        if (html == null || html.trim().isEmpty()) {
            call.reject("لا يوجد محضر جاهز للطباعة");
            return;
        }
        final String jobName = call.getString("jobName", "WHB Lex");
        final String baseUrl = call.getString("baseUrl", "https://localhost/");
        getActivity().runOnUiThread(() -> {
            try {
                destroyView();
                WebView view = new WebView(getActivity());
                view.getSettings().setJavaScriptEnabled(false);
                view.getSettings().setAllowFileAccess(false);
                view.getSettings().setAllowContentAccess(false);
                view.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView web, String url) {
                        try {
                            PrintManager manager =
                                (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                            if (manager == null) {
                                call.reject("خدمة الطباعة غير متاحة على هذا الجهاز");
                                return;
                            }
                            String name = "WHB-" + jobName;
                            PrintDocumentAdapter adapter = web.createPrintDocumentAdapter(name);
                            PrintAttributes attributes = new PrintAttributes.Builder()
                                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                .build();
                            manager.print(name, adapter, attributes);
                            JSObject result = new JSObject();
                            result.put("ok", true);
                            call.resolve(result);
                        } catch (Exception error) {
                            call.reject(
                                error.getMessage() == null ? "تعذر فتح نافذة الطباعة" : error.getMessage()
                            );
                        }
                    }
                });
                printView = view;
                view.loadDataWithBaseURL(baseUrl, html, "text/html", "UTF-8", null);
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "تعذر تجهيز المحضر للطباعة" : error.getMessage());
            }
        });
    }
}
