package dev.sandronym.mapbuilder;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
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

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQ = 4201;

    private LocalMapServer server;
    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#12100e"));
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);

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
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;

                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                String[] accept = params != null ? params.getAcceptTypes() : null;
                boolean imageOnly = accept != null && accept.length == 1 && "image/*".equals(accept[0]);
                if (imageOnly) {
                    intent.setType("image/*");
                } else {
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                            "image/*", "image/svg+xml", "application/json", "application/geo+json", "text/plain", "*/*"
                    });
                }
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

        try {
            server = new LocalMapServer(this);
            int port = server.start();
            webView.loadUrl("http://127.0.0.1:" + port + "/");
        } catch (Exception e) {
            Toast.makeText(this, "Lokaler MapBuilder-Server konnte nicht starten: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQ) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                Uri uri = data.getData();
                if (uri != null) {
                    results = new Uri[]{uri};
                }
            }
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                    "(function(){" +
                            "var h=document.getElementById('hausmeister-modal');" +
                            "if(h && !h.classList.contains('hidden')){h.classList.add('hidden');return 'handled';}" +
                            "var m=document.getElementById('settings-modal');" +
                            "if(m && !m.classList.contains('hidden')){m.classList.add('hidden');return 'handled';}" +
                            "var w=document.querySelector('.workspace');" +
                            "if(w && (w.classList.contains('mobile-left-open')||w.classList.contains('mobile-right-open'))){w.classList.remove('mobile-left-open','mobile-right-open');return 'handled';}" +
                            "return 'exit';" +
                            "})()",
                    val -> {
                        if (val == null || !val.contains("handled")) {
                            super.onBackPressed();
                        }
                    });
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (server != null) server.stop();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }

    private final class AndroidBridge {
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
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) dir = getFilesDir();
                    dir.mkdirs();
                    File outFile = new File(dir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                    }
                    return outFile.getAbsolutePath();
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
                File dir = new File(getCacheDir(), "exports");
                dir.mkdirs();
                File outFile = new File(dir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                }
                Uri contentUri = Uri.parse("content://" + ExportFileProvider.AUTHORITY + "/" + safeName);
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType((mimeType == null || mimeType.isEmpty()) ? "application/zip" : mimeType);
                intent.putExtra(Intent.EXTRA_STREAM, contentUri);
                if (subject != null) intent.putExtra(Intent.EXTRA_SUBJECT, subject);
                if (text != null) intent.putExtra(Intent.EXTRA_TEXT, text);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> startActivity(Intent.createChooser(intent, "Hausmeister-ZIP teilen")));
                return true;
            } catch (Exception e) {
                throw new RuntimeException(e.getMessage());
            }
        }
    }
}
