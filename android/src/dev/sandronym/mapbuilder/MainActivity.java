package dev.sandronym.mapbuilder;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQ = 4201;
    private static final String STATE_CHOOSER_PENDING = "mapbuilder_file_chooser_pending";
    private static final String BG_COLOR = "#12110f";

    private LocalMapServer server;
    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private Object backCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        setupEdgeToEdge();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor(BG_COLOR));
        setContentView(webView);

        applyInsetsListener(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);

        if (savedInstanceState != null && savedInstanceState.getBoolean(STATE_CHOOSER_PENDING, false)) {
            Toast.makeText(this, "Dateiauswahl wurde unterbrochen.", Toast.LENGTH_SHORT).show();
        }

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();
                if ("127.0.0.1".equals(host) || "localhost".equals(host)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    try {
                        filePathCallback.onReceiveValue(null);
                    } catch (Exception ignored) {
                    }
                }
                filePathCallback = callback;

                boolean multiple = params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                String[] accept = params != null ? params.getAcceptTypes() : null;
                List<String> mimes = mapAcceptTypes(accept);

                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (mimes.size() == 1) {
                    intent.setType(mimes.get(0));
                } else {
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
                }
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
                try {
                    startActivityForResult(intent, FILE_CHOOSER_REQ);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "Dateiauswahl nicht verfügbar.", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            android.window.OnBackInvokedCallback cb = this::handleBack;
            backCallback = cb;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
        }

        try {
            server = new LocalMapServer(this);
            int port = server.start();
            webView.loadUrl("http://127.0.0.1:" + port + "/");
        } catch (Exception e) {
            Toast.makeText(this, "Lokaler MapBuilder-Server konnte nicht starten: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void setupEdgeToEdge() {
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
        }
    }

    private void applyInsetsListener(WebView view) {
        view.setOnApplyWindowInsetsListener((v, insets) -> {
            int left;
            int top;
            int right;
            int bottom;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars()
                                | WindowInsets.Type.displayCutout()
                                | WindowInsets.Type.ime());
                left = bars.left;
                top = bars.top;
                right = bars.right;
                bottom = bars.bottom;
                v.setPadding(left, top, right, bottom);
                return WindowInsets.CONSUMED;
            } else {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
                v.setPadding(left, top, right, bottom);
                return insets.consumeSystemWindowInsets();
            }
        });
        view.requestApplyInsets();
    }

    private static List<String> mapAcceptTypes(String[] accept) {
        Set<String> out = new LinkedHashSet<>();
        if (accept != null) {
            for (String raw : accept) {
                if (raw == null) continue;
                String token = raw.trim().toLowerCase(Locale.US);
                if (token.isEmpty()) continue;
                int dot = token.lastIndexOf('.');
                if (dot >= 0 && !token.contains("/")) {
                    String ext = token.substring(dot);
                    switch (ext) {
                        case ".svg":
                            out.add("image/svg+xml");
                            break;
                        case ".json":
                        case ".map.json":
                            out.add("application/json");
                            break;
                        case ".geojson":
                            out.add("application/geo+json");
                            out.add("application/json");
                            break;
                        case ".txt":
                            out.add("text/plain");
                            break;
                        case ".png":
                            out.add("image/png");
                            break;
                        case ".jpg":
                        case ".jpeg":
                            out.add("image/jpeg");
                            break;
                        case ".webp":
                            out.add("image/webp");
                            break;
                        default:
                            out.add("*/*");
                            break;
                    }
                } else if ("image/*".equals(token) || "image/png".equals(token) || "image/jpeg".equals(token)
                        || "image/webp".equals(token) || "image/svg+xml".equals(token)
                        || "application/json".equals(token) || "application/geo+json".equals(token)
                        || "text/plain".equals(token) || "*/*".equals(token)) {
                    out.add(token);
                }
            }
        }
        if (out.isEmpty()) out.add("*/*");
        return new ArrayList<>(out);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putBoolean(STATE_CHOOSER_PENDING, filePathCallback != null);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQ) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    List<Uri> uris = new ArrayList<>();
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri uri = clip.getItemAt(i).getUri();
                        if (uri != null) uris.add(uri);
                    }
                    if (!uris.isEmpty()) results = uris.toArray(new Uri[0]);
                } else {
                    Uri uri = data.getData();
                    if (uri != null) results = new Uri[]{uri};
                }
            }
            if (filePathCallback != null) {
                try {
                    filePathCallback.onReceiveValue(results);
                } catch (Exception ignored) {
                }
                filePathCallback = null;
            }
        }
    }

    private void finishBack() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            finish();
        } else {
            super.onBackPressed();
        }
    }

    private void handleBack() {
        if (webView == null) {
            finishBack();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{return !!(window.__mapbuilderHandleBack && window.__mapbuilderHandleBack());}catch(e){return false;}})()",
                value -> {
                    if (!"true".equals(value)) {
                        finishBack();
                    }
                });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && backCallback != null) {
            try {
                getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(
                        (android.window.OnBackInvokedCallback) backCallback);
            } catch (Exception ignored) {
            }
            backCallback = null;
        }
        if (filePathCallback != null) {
            try {
                filePathCallback.onReceiveValue(null);
            } catch (Exception ignored) {
            }
            filePathCallback = null;
        }
        if (server != null) server.stop();
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidBridge");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private final class AndroidBridge {
        @JavascriptInterface
        public String getApiToken() {
            return server != null ? server.getToken() : "";
        }

        @JavascriptInterface
        public String saveExport(String filename, String mimeType, String base64Data) {
            try {
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                String safeName = (filename == null || filename.trim().isEmpty())
                        ? "mapbuilder-export.png"
                        : filename.replaceAll("[^a-zA-Z0-9._-]", "_");
                String mime = (mimeType == null || mimeType.isEmpty()) ? "application/octet-stream" : mimeType;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/MapBuilder");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    ContentResolver resolver = getContentResolver();
                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new IllegalStateException("MediaStore-Download fehlgeschlagen.");
                    try (OutputStream os = resolver.openOutputStream(uri)) {
                        if (os == null) throw new IllegalStateException("Ausgabestrom konnte nicht geöffnet werden.");
                        os.write(bytes);
                    }
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(uri, values, null, null);
                    return "Downloads/MapBuilder/" + safeName;
                } else {
                    File outFile = writeExportFile(bytes, safeName);
                    shareExportFile(outFile, mime, "MapBuilder Export", safeName, "Export teilen");
                    return "Geteilt: " + safeName;
                }
            } catch (Exception e) {
                throw new RuntimeException(e.getMessage());
            }
        }

        @JavascriptInterface
        public boolean shareExport(String filename, String mimeType, String base64Data, String subject, String text) {
            try {
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                String safeName = (filename == null || filename.trim().isEmpty())
                        ? "mapbuilder-hausmeister.zip"
                        : filename.replaceAll("[^a-zA-Z0-9._-]", "_");
                String mime = (mimeType == null || mimeType.isEmpty()) ? "application/zip" : mimeType;
                File outFile = writeExportFile(bytes, safeName);
                shareExportFile(outFile, mime, subject, text, "Hausmeister-ZIP teilen");
                return true;
            } catch (Exception e) {
                throw new RuntimeException(e.getMessage());
            }
        }
    }

    private File writeExportFile(byte[] bytes, String safeName) throws Exception {
        File dir = new File(getCacheDir(), "exports");
        dir.mkdirs();
        File outFile = new File(dir, safeName);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(bytes);
        }
        return outFile;
    }

    private void shareExportFile(File outFile, String mime, String subject, String text, String chooserTitle) {
        Uri contentUri = Uri.parse("content://" + ExportFileProvider.AUTHORITY + "/" + outFile.getName());
        Intent intent = new Intent(Intent.ACTION_SEND);
        intent.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
        intent.putExtra(Intent.EXTRA_STREAM, contentUri);
        if (subject != null) intent.putExtra(Intent.EXTRA_SUBJECT, subject);
        if (text != null) intent.putExtra(Intent.EXTRA_TEXT, text);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        runOnUiThread(() -> {
            try {
                startActivity(Intent.createChooser(intent, chooserTitle));
            } catch (Exception ignored) {
            }
        });
    }
}
