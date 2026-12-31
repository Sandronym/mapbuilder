package dev.sandronym.mapbuilder;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Embedded localhost HTTP server for MapBuilder Android.
 * Serves ES modules from APK assets cleanly (no file:// CORS restrictions)
 * and implements local project/style/config storage + AI/OSM HTTPS gateways.
 */
public final class LocalMapServer {
    private static final String PREFS_NAME = "mapbuilder_ai_config";
    private final Context context;
    private final AssetManager assets;
    private final File projectsDir;
    private final File stylesDir;
    private final File hausmeisterDir;
    private final File hausmeisterFile;
    private final Object hausmeisterLock = new Object();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket serverSocket;
    private volatile boolean running;
    private int port;

    public LocalMapServer(Context context) {
        this.context = context.getApplicationContext();
        this.assets = this.context.getAssets();
        this.projectsDir = new File(this.context.getFilesDir(), "projects");
        this.stylesDir = new File(this.context.getFilesDir(), "styles");
        this.hausmeisterDir = new File(this.context.getFilesDir(), "hausmeister");
        this.hausmeisterFile = new File(this.hausmeisterDir, "store.json");
        this.projectsDir.mkdirs();
        this.stylesDir.mkdirs();
        this.hausmeisterDir.mkdirs();
    }

    public int start() throws IOException {
        serverSocket = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
        port = serverSocket.getLocalPort();
        running = true;
        pool.execute(() -> {
            while (running) {
                try {
                    final Socket client = serverSocket.accept();
                    pool.execute(() -> handleClient(client));
                } catch (IOException ignored) {
                    if (!running) break;
                }
            }
        });
        return port;
    }

    public int getPort() {
        return port;
    }

    public void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) {
        }
        pool.shutdownNow();
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(30000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.US);
            String rawTarget = parts[1];
            int qIdx = rawTarget.indexOf('?');
            String path = URLDecoder.decode(qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget, "UTF-8");

            Map<String, String> headers = new HashMap<>();
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    headers.put(line.substring(0, colon).trim().toLowerCase(Locale.US), line.substring(colon + 1).trim());
                }
            }

            byte[] body = new byte[0];
            String clStr = headers.get("content-length");
            if (clStr != null) {
                int len = Integer.parseInt(clStr);
                if (len > 18 * 1024 * 1024) {
                    sendJson(out, 413, "{\"error\":\"Anfrage zu groß.\"}");
                    return;
                }
                if (len > 0) {
                    body = readExact(in, len);
                }
            }

            if (path.startsWith("/api/")) {
                handleApi(method, path, new String(body, StandardCharsets.UTF_8), out);
            } else {
                serveAsset(path, out);
            }
        } catch (Exception e) {
            // Connection closed or malformed request
        }
    }

    private void serveAsset(String path, OutputStream out) throws IOException {
        if (path.contains("..")) {
            sendText(out, 403, "Forbidden");
            return;
        }
        String assetPath;
        if (path.equals("/") || path.isEmpty()) {
            assetPath = "public/index.html";
        } else if (path.startsWith("/shared/")) {
            assetPath = "shared/" + path.substring("/shared/".length());
        } else if (path.equals("/assets/icon.svg")) {
            assetPath = "icon.svg";
        } else {
            assetPath = "public" + path;
        }

        try (InputStream is = assets.open(assetPath)) {
            byte[] data = readAllBytes(is);
            sendBytes(out, 200, mimeFor(assetPath), data, "public, max-age=60");
        } catch (IOException notFound) {
            sendText(out, 404, "Not Found: " + path);
        }
    }

    private void handleApi(String method, String path, String bodyStr, OutputStream out) throws IOException {
        try {
            if ("GET".equals(method) && "/api/health".equals(path)) {
                JSONObject cfg = getPublicConfig();
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("service", "mapbuilder-android");
                res.put("version", "1.0.0");
                res.put("aiConfigured", cfg.optBoolean("configured", false));
                sendJson(out, 200, res.toString());
                return;
            }

            // Projects CRUD
            if ("GET".equals(method) && "/api/projects".equals(path)) {
                JSONArray list = new JSONArray();
                File[] files = projectsDir.listFiles((d, n) -> n.endsWith(".json"));
                if (files != null) {
                    for (File f : files) {
                        try {
                            JSONObject raw = new JSONObject(readFileString(f));
                            JSONObject item = new JSONObject();
                            item.put("id", raw.optString("id"));
                            item.put("title", raw.optString("title", "Unbenannt"));
                            item.put("subtitle", raw.optString("subtitle", ""));
                            item.put("styleId", raw.optString("styleId", "tolkien-parchment"));
                            item.put("source", raw.optString("source", "manual"));
                            item.put("updatedAt", raw.optString("updatedAt", ""));
                            JSONObject counts = new JSONObject();
                            counts.put("polygons", raw.optJSONArray("polygons") != null ? raw.optJSONArray("polygons").length() : 0);
                            counts.put("polylines", raw.optJSONArray("polylines") != null ? raw.optJSONArray("polylines").length() : 0);
                            counts.put("points", raw.optJSONArray("points") != null ? raw.optJSONArray("points").length() : 0);
                            counts.put("labels", raw.optJSONArray("labels") != null ? raw.optJSONArray("labels").length() : 0);
                            item.put("counts", counts);
                            list.put(item);
                        } catch (Exception ignored) {
                        }
                    }
                }
                JSONObject res = new JSONObject();
                res.put("projects", list);
                sendJson(out, 200, res.toString());
                return;
            }

            if ("POST".equals(method) && "/api/projects".equals(path)) {
                JSONObject payload = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                JSONObject doc = payload.has("document") ? payload.getJSONObject("document") : payload;
                String slug = safeSlug(doc.optString("id", ""));
                if (slug.isEmpty()) slug = "map-" + Long.toString(System.currentTimeMillis(), 36);
                doc.put("id", slug);
                doc.put("updatedAt", isoNow());
                writeFileString(new File(projectsDir, slug + ".json"), doc.toString(2));
                JSONObject res = new JSONObject();
                res.put("project", doc);
                sendJson(out, 201, res.toString());
                return;
            }

            if (path.startsWith("/api/projects/")) {
                String slug = safeSlug(path.substring("/api/projects/".length()));
                File target = new File(projectsDir, slug + ".json");
                if ("GET".equals(method)) {
                    if (!target.exists()) {
                        sendJson(out, 404, "{\"error\":\"Projekt nicht gefunden.\"}");
                        return;
                    }
                    JSONObject res = new JSONObject();
                    res.put("project", new JSONObject(readFileString(target)));
                    sendJson(out, 200, res.toString());
                    return;
                }
                if ("DELETE".equals(method)) {
                    boolean ok = target.exists() && target.delete();
                    sendJson(out, ok ? 200 : 404, ok ? "{\"ok\":true}" : "{\"error\":\"Projekt nicht gefunden.\"}");
                    return;
                }
            }

            // Custom Styles CRUD
            if ("GET".equals(method) && "/api/styles".equals(path)) {
                JSONArray list = new JSONArray();
                File[] files = stylesDir.listFiles((d, n) -> n.endsWith(".json"));
                if (files != null) {
                    for (File f : files) {
                        try {
                            list.put(new JSONObject(readFileString(f)));
                        } catch (Exception ignored) {
                        }
                    }
                }
                JSONObject res = new JSONObject();
                res.put("styles", list);
                sendJson(out, 200, res.toString());
                return;
            }

            if ("POST".equals(method) && "/api/styles".equals(path)) {
                JSONObject payload = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                JSONObject st = payload.has("style") ? payload.getJSONObject("style") : payload;
                String slug = safeSlug(st.optString("id", ""));
                if (slug.isEmpty()) slug = "style-" + Long.toString(System.currentTimeMillis(), 36);
                st.put("id", slug);
                st.put("builtin", false);
                writeFileString(new File(stylesDir, slug + ".json"), st.toString(2));
                JSONObject res = new JSONObject();
                res.put("style", st);
                sendJson(out, 201, res.toString());
                return;
            }

            if ("DELETE".equals(method) && path.startsWith("/api/styles/")) {
                String slug = safeSlug(path.substring("/api/styles/".length()));
                File target = new File(stylesDir, slug + ".json");
                boolean ok = target.exists() && target.delete();
                sendJson(out, ok ? 200 : 400, ok ? "{\"ok\":true}" : "{\"error\":\"Stil konnte nicht gelöscht werden.\"}");
                return;
            }

            // API Config
            if ("GET".equals(method) && "/api/config".equals(path)) {
                sendJson(out, 200, getPublicConfig().toString());
                return;
            }

            if ("POST".equals(method) && "/api/config".equals(path)) {
                JSONObject patch = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                saveConfig(patch);
                sendJson(out, 200, getPublicConfig().toString());
                return;
            }

            // AI Gateways
            if ("POST".equals(method) && "/api/ai/test".equals(path)) {
                JSONObject patch = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                JSONObject cfg = mergeWithStoredConfig(patch);
                String reply = callLlm(cfg, "Antworte ausschließlich mit {\"ok\":true}.", "Ping", null, false);
                JSONObject parsed = extractJson(reply);
                JSONObject res = new JSONObject();
                res.put("ok", parsed.optBoolean("ok", true));
                res.put("provider", cfg.optString("provider"));
                res.put("model", cfg.optString("textModel"));
                sendJson(out, 200, res.toString());
                return;
            }

            if ("POST".equals(method) && "/api/ai/text-to-map".equals(path)) {
                JSONObject reqJson = new JSONObject(bodyStr);
                String prompt = reqJson.optString("prompt", "").trim();
                if (prompt.isEmpty()) {
                    sendJson(out, 400, "{\"error\":\"Prompt fehlt.\"}");
                    return;
                }
                JSONObject cfg = mergeWithStoredConfig(null);
                String sys = "Du bist ein Meister-Kartograph. Erstelle ein valides JSON-Objekt im Format MapDocument v1 mit width: 1200, height: 720, polygons, polylines, points, labels, ornaments. Alle Koordinaten innerhalb [40..1160]x[40..680]. Gib ausschließlich JSON zurück.";
                JSONObject doc = extractJson(callLlm(cfg, sys, "Karte erstellen: " + prompt, null, false));
                doc.put("source", "text_ai");
                JSONObject res = new JSONObject();
                res.put("document", doc);
                sendJson(out, 200, res.toString());
                return;
            }

            if ("POST".equals(method) && "/api/ai/image-to-map".equals(path)) {
                JSONObject reqJson = new JSONObject(bodyStr);
                String img = reqJson.optString("imageDataUrl", "");
                String mode = reqJson.optString("mode", "atlas_photo");
                JSONObject cfg = mergeWithStoredConfig(null);
                String sys = "Analysiere dieses Kartenbild (Modus: " + mode + ") und extrahiere Landmassen, Seen, Wälder, Gebirgskämme, Flüsse, Straßen, Städte, Burgen, Gipfel und Beschriftungen als MapDocument v1 JSON (width:1200,height:720). Gib ausschließlich JSON zurück.";
                JSONObject doc = extractJson(callLlm(cfg, sys, "Extrahiere alle geographischen Vektorelemente.", img, true));
                doc.put("source", "image_ai");
                JSONObject res = new JSONObject();
                res.put("document", doc);
                sendJson(out, 200, res.toString());
                return;
            }

            if ("POST".equals(method) && "/api/ai/analyze-style".equals(path)) {
                JSONObject reqJson = new JSONObject(bodyStr);
                String img = reqJson.optString("imageDataUrl", "");
                JSONObject cfg = mergeWithStoredConfig(null);
                String sys = "Du bist ein Kartographie-Stilanalyst. Analysiere das Referenzkarten-Design und gib ausschließlich ein StyleSpec v1 JSON mit name, description, palette, texture, coastline, mountains, forests, ornaments und deutscher analysis (berge, fluesse, waelder, meere, seen, staedte, burgen, vegetation, schnee, typografie, rahmen) zurück.";
                JSONObject st = extractJson(callLlm(cfg, sys, "Analysiere den Stil dieser Referenzkarte als StyleSpec JSON.", img, true));
                st.put("id", "ai-style-" + Long.toString(System.currentTimeMillis(), 36));
                st.put("builtin", false);
                st.put("referenceNote", "Analysiert via KI-Vision (" + cfg.optString("provider") + ").");
                JSONObject res = new JSONObject();
                res.put("style", st);
                sendJson(out, 200, res.toString());
                return;
            }

            // OSM Overpass extractor
            if ("POST".equals(method) && "/api/osm/extract".equals(path)) {
                JSONObject bbox = new JSONObject(bodyStr);
                sendJson(out, 200, handleOsmExtract(bbox).toString());
                return;
            }

            // Hausmeister & Troubles endpoints
            if (path.startsWith("/api/hausmeister")) {
                handleHausmeisterApi(method, path, bodyStr, out);
                return;
            }

            sendJson(out, 404, "{\"error\":\"Unbekannter API-Endpunkt.\"}");
        } catch (Exception e) {
            JSONObject err = new JSONObject();
            try {
                err.put("error", e.getMessage() != null ? e.getMessage() : "Serverfehler");
            } catch (Exception ignored) {
            }
            sendJson(out, 500, err.toString());
        }
    }

    private void handleHausmeisterApi(String method, String path, String bodyStr, OutputStream out) throws Exception {
        synchronized (hausmeisterLock) {
            JSONObject store = readHausmeisterStore();
            if ("GET".equals(method) && "/api/hausmeister".equals(path)) {
                sendJson(out, 200, store.toString());
                return;
            }
            if ("POST".equals(method) && "/api/hausmeister/entries".equals(path)) {
                JSONObject body = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                String text = body.optString("text", "").trim();
                JSONArray rawAtts = body.optJSONArray("attachments");
                JSONArray cleanAtts = new JSONArray();
                if (rawAtts != null) {
                    for (int i = 0; i < Math.min(rawAtts.length(), 6); i++) {
                        JSONObject a = rawAtts.optJSONObject(i);
                        if (a != null && a.optString("dataUrl", "").startsWith("data:")) {
                            cleanAtts.put(new JSONObject()
                                    .put("name", a.optString("name", "screenshot.png"))
                                    .put("mimeType", a.optString("mimeType", "image/png"))
                                    .put("dataUrl", a.optString("dataUrl")));
                        }
                    }
                }
                if (text.isEmpty() && cleanAtts.length() == 0) {
                    sendJson(out, 400, "{\"error\":\"Notiz oder Screenshot erforderlich.\"}");
                    return;
                }
                JSONArray entries = store.getJSONArray("entries");
                long maxId = 0;
                for (int i = 0; i < entries.length(); i++) {
                    maxId = Math.max(maxId, entries.getJSONObject(i).optLong("id", 0));
                }
                JSONObject entry = new JSONObject()
                        .put("id", maxId + 1)
                        .put("created_at", System.currentTimeMillis())
                        .put("screen", body.optString("screen", "App").trim())
                        .put("text", text.isEmpty() ? "(Screenshot angehängt)" : text)
                        .put("attachments", cleanAtts);
                entries.put(entry);
                writeHausmeisterStore(store);
                sendJson(out, 201, new JSONObject().put("entry", entry).put("state", store).toString());
                return;
            }
            if (path.startsWith("/api/hausmeister/entries/")) {
                long targetId = Long.parseLong(path.substring("/api/hausmeister/entries/".length()));
                JSONArray entries = store.getJSONArray("entries");
                if ("PUT".equals(method)) {
                    JSONObject body = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                    String text = body.optString("text", "").trim();
                    if (text.isEmpty()) {
                        sendJson(out, 400, "{\"error\":\"Text darf nicht leer sein.\"}");
                        return;
                    }
                    JSONObject edited = null;
                    for (int i = 0; i < entries.length(); i++) {
                        JSONObject e = entries.getJSONObject(i);
                        if (e.optLong("id") == targetId) {
                            e.put("text", text);
                            edited = e;
                            break;
                        }
                    }
                    if (edited == null) {
                        sendJson(out, 404, "{\"error\":\"Notiz nicht gefunden.\"}");
                        return;
                    }
                    writeHausmeisterStore(store);
                    sendJson(out, 200, new JSONObject().put("entry", edited).put("state", store).toString());
                    return;
                }
                if ("DELETE".equals(method)) {
                    JSONArray next = new JSONArray();
                    boolean found = false;
                    for (int i = 0; i < entries.length(); i++) {
                        JSONObject e = entries.getJSONObject(i);
                        if (e.optLong("id") == targetId) found = true;
                        else next.put(e);
                    }
                    if (!found) {
                        sendJson(out, 404, "{\"error\":\"Notiz nicht gefunden.\"}");
                        return;
                    }
                    store.put("entries", next);
                    writeHausmeisterStore(store);
                    sendJson(out, 200, new JSONObject().put("ok", true).put("state", store).toString());
                    return;
                }
            }
            if ("POST".equals(method) && "/api/hausmeister/troubles".equals(path)) {
                JSONObject body = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                JSONArray troubles = store.getJSONArray("troubles");
                long maxId = 0;
                for (int i = 0; i < troubles.length(); i++) {
                    maxId = Math.max(maxId, troubles.getJSONObject(i).optLong("id", 0));
                }
                JSONObject t = new JSONObject()
                        .put("id", maxId + 1)
                        .put("created_at", System.currentTimeMillis())
                        .put("source", body.optString("source", "App"))
                        .put("category", body.optString("category", "APP_ERROR"))
                        .put("user_message", body.optString("userMessage", ""))
                        .put("assistant_reply", body.optString("assistantReply", ""))
                        .put("reason", body.optString("reason", ""));
                troubles.put(t);
                while (troubles.length() > 200) troubles.remove(0);
                writeHausmeisterStore(store);
                sendJson(out, 201, new JSONObject().put("entry", t).put("state", store).toString());
                return;
            }
            if ("POST".equals(method) && "/api/hausmeister/clear".equals(path)) {
                JSONObject body = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                boolean clearNotes = body.optBoolean("clearNotes", false);
                boolean clearShots = body.optBoolean("clearScreenshots", false);
                boolean clearTroubles = body.optBoolean("clearTroubles", false);
                if (clearNotes) {
                    store.put("entries", new JSONArray());
                } else if (clearShots) {
                    JSONArray entries = store.getJSONArray("entries");
                    for (int i = 0; i < entries.length(); i++) {
                        entries.getJSONObject(i).put("attachments", new JSONArray());
                    }
                }
                if (clearTroubles) {
                    store.put("troubles", new JSONArray());
                }
                writeHausmeisterStore(store);
                sendJson(out, 200, store.toString());
                return;
            }
            if ("POST".equals(method) && "/api/hausmeister/prefs".equals(path)) {
                JSONObject body = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                if (body.has("showReplies")) store.put("showReplies", body.optBoolean("showReplies", true));
                writeHausmeisterStore(store);
                sendJson(out, 200, store.toString());
                return;
            }
            sendJson(out, 404, "{\"error\":\"Unbekannter Hausmeister-Endpunkt.\"}");
        }
    }

    private JSONObject readHausmeisterStore() {
        try {
            if (hausmeisterFile.exists()) {
                JSONObject raw = new JSONObject(readFileString(hausmeisterFile));
                if (!raw.has("entries")) raw.put("entries", new JSONArray());
                if (!raw.has("troubles")) raw.put("troubles", new JSONArray());
                if (!raw.has("showReplies")) raw.put("showReplies", true);
                return raw;
            }
        } catch (Exception ignored) {
        }
        try {
            return new JSONObject()
                    .put("entries", new JSONArray())
                    .put("troubles", new JSONArray())
                    .put("showReplies", true);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private void writeHausmeisterStore(JSONObject store) throws Exception {
        hausmeisterDir.mkdirs();
        writeFileString(hausmeisterFile, store.toString(2));
    }

    private JSONObject handleOsmExtract(JSONObject b) {
        JSONObject fallback = new JSONObject();
        try {
            double south = b.getDouble("south");
            double west = b.getDouble("west");
            double north = b.getDouble("north");
            double east = b.getDouble("east");
            double cLat = (south + north) * 0.5;
            double cLon = (west + east) * 0.5;
            double latSpan = Math.min(2.6, Math.abs(north - south));
            double lonSpan = Math.min(3.8, Math.abs(east - west));
            double s = cLat - latSpan * 0.5;
            double n = cLat + latSpan * 0.5;
            double w = cLon - lonSpan * 0.5;
            double e = cLon + lonSpan * 0.5;

            String q = String.format(Locale.US,
                    "[out:json][timeout:10];(way[\"natural\"=\"coastline\"](%f,%f,%f,%f);way[\"natural\"=\"water\"](%f,%f,%f,%f);way[\"waterway\"=\"river\"](%f,%f,%f,%f);way[\"landuse\"=\"forest\"](%f,%f,%f,%f);node[\"natural\"=\"peak\"](%f,%f,%f,%f);node[\"historic\"=\"castle\"](%f,%f,%f,%f);node[\"place\"~\"city|town\"](%f,%f,%f,%f););out geom 160;",
                    s, w, n, e, s, w, n, e, s, w, n, e, s, w, n, e, s, w, n, e, s, w, n, e, s, w, n, e);

            HttpURLConnection conn = (HttpURLConnection) new URL("https://overpass-api.de/api/interpreter").openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(9000);
            conn.setReadTimeout(12000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
            conn.setRequestProperty("User-Agent", "MapBuilderAndroid/1.0");
            byte[] payload = ("data=" + URLEncoder.encode(q, "UTF-8")).getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
            }
            if (conn.getResponseCode() == 200) {
                String resp = new String(readAllBytes(conn.getInputStream()), StandardCharsets.UTF_8);
                JSONObject data = new JSONObject(resp);
                JSONArray els = data.optJSONArray("elements");
                if (els != null && els.length() > 0) {
                    data.put("source", "overpass");
                    return data;
                }
            }
            fallback.put("source", "fallback");
            fallback.put("notice", "Overpass nicht erreichbar — lokale Regionalkarte erstellt.");
        } catch (Exception ex) {
            try {
                fallback.put("source", "fallback");
                fallback.put("notice", "Offline/Overpass-Fallback — lokale Regionalkarte erstellt.");
            } catch (Exception ignored) {
            }
        }
        return fallback;
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private JSONObject getPublicConfig() throws Exception {
        SharedPreferences p = prefs();
        String provider = p.getString("provider", "gemini");
        String key = p.getString("apiKey", "");
        JSONObject out = new JSONObject();
        out.put("configured", !key.isEmpty());
        out.put("provider", provider);
        out.put("maskedKey", maskKey(key));
        out.put("textModel", p.getString("textModel", defaultModel(provider, false)));
        out.put("visionModel", p.getString("visionModel", defaultModel(provider, true)));
        out.put("customBaseUrl", p.getString("customBaseUrl", ""));
        out.put("source", key.isEmpty() ? "none" : "device");
        return out;
    }

    private void saveConfig(JSONObject patch) {
        SharedPreferences p = prefs();
        SharedPreferences.Editor ed = p.edit();
        String provider = patch.optString("provider", p.getString("provider", "gemini"));
        ed.putString("provider", provider);
        if (patch.optBoolean("clearKey", false)) {
            ed.putString("apiKey", "");
        } else {
            String newKey = patch.optString("apiKey", "").trim();
            if (!newKey.isEmpty()) ed.putString("apiKey", newKey);
        }
        String tm = patch.optString("textModel", "").trim();
        String vm = patch.optString("visionModel", "").trim();
        ed.putString("textModel", tm.isEmpty() ? defaultModel(provider, false) : tm);
        ed.putString("visionModel", vm.isEmpty() ? defaultModel(provider, true) : vm);
        if (patch.has("customBaseUrl")) {
            ed.putString("customBaseUrl", patch.optString("customBaseUrl", "").trim());
        }
        ed.apply();
    }

    private JSONObject mergeWithStoredConfig(JSONObject override) throws Exception {
        SharedPreferences p = prefs();
        JSONObject cfg = new JSONObject();
        String provider = override != null && !override.optString("provider", "").isEmpty()
                ? override.optString("provider")
                : p.getString("provider", "gemini");
        String key = override != null && !override.optString("apiKey", "").trim().isEmpty()
                ? override.optString("apiKey").trim()
                : p.getString("apiKey", "");
        cfg.put("provider", provider);
        cfg.put("apiKey", key);
        cfg.put("textModel", override != null && !override.optString("textModel", "").trim().isEmpty()
                ? override.optString("textModel").trim()
                : p.getString("textModel", defaultModel(provider, false)));
        cfg.put("visionModel", override != null && !override.optString("visionModel", "").trim().isEmpty()
                ? override.optString("visionModel").trim()
                : p.getString("visionModel", defaultModel(provider, true)));
        cfg.put("customBaseUrl", override != null && override.has("customBaseUrl")
                ? override.optString("customBaseUrl", "").trim()
                : p.getString("customBaseUrl", ""));
        return cfg;
    }

    private String callLlm(JSONObject cfg, String sysPrompt, String userPrompt, String imageDataUrl, boolean vision) throws Exception {
        String apiKey = cfg.optString("apiKey", "").trim();
        if (apiKey.isEmpty()) throw new IllegalStateException("Kein API-Schlüssel konfiguriert.");
        String provider = cfg.optString("provider", "gemini");
        String model = vision ? cfg.optString("visionModel") : cfg.optString("textModel");

        String imgMime = null;
        String imgB64 = null;
        if (imageDataUrl != null && imageDataUrl.startsWith("data:")) {
            int semi = imageDataUrl.indexOf(";base64,");
            if (semi > 5) {
                imgMime = imageDataUrl.substring(5, semi);
                imgB64 = imageDataUrl.substring(semi + 8);
            }
        }

        if ("gemini".equals(provider)) {
            JSONArray parts = new JSONArray();
            parts.put(new JSONObject().put("text", sysPrompt + "\n\n" + userPrompt));
            if (imgB64 != null) {
                parts.put(new JSONObject().put("inline_data",
                        new JSONObject().put("mime_type", imgMime).put("data", imgB64)));
            }
            JSONObject body = new JSONObject()
                    .put("contents", new JSONArray().put(new JSONObject().put("parts", parts)))
                    .put("generationConfig", new JSONObject().put("responseMimeType", "application/json").put("temperature", 0.4));
            String url = "https://generativelanguage.googleapis.com/v1beta/models/"
                    + URLEncoder.encode(model, "UTF-8") + ":generateContent?key=" + URLEncoder.encode(apiKey, "UTF-8");
            JSONObject resp = postJson(url, body.toString(), null);
            return resp.getJSONArray("candidates").getJSONObject(0)
                    .getJSONObject("content").getJSONArray("parts").getJSONObject(0).getString("text");
        }

        if ("anthropic".equals(provider)) {
            JSONArray content = new JSONArray();
            if (imgB64 != null) {
                content.put(new JSONObject().put("type", "image").put("source",
                        new JSONObject().put("type", "base64").put("media_type", imgMime).put("data", imgB64)));
            }
            content.put(new JSONObject().put("type", "text").put("text", userPrompt));
            JSONObject body = new JSONObject()
                    .put("model", model)
                    .put("max_tokens", 4096)
                    .put("system", sysPrompt)
                    .put("messages", new JSONArray().put(new JSONObject().put("role", "user").put("content", content)));
            Map<String, String> hdr = new HashMap<>();
            hdr.put("x-api-key", apiKey);
            hdr.put("anthropic-version", "2023-06-01");
            JSONObject resp = postJson("https://api.anthropic.com/v1/messages", body.toString(), hdr);
            return resp.getJSONArray("content").getJSONObject(0).getString("text");
        }

        // OpenAI or Custom OpenAI-compatible
        String baseUrl = "custom".equals(provider) && !cfg.optString("customBaseUrl", "").isEmpty()
                ? cfg.optString("customBaseUrl").replaceAll("/+$", "")
                : "https://api.openai.com/v1";
        JSONArray uContent = new JSONArray();
        uContent.put(new JSONObject().put("type", "text").put("text", userPrompt));
        if (imgB64 != null) {
            uContent.put(new JSONObject().put("type", "image_url")
                    .put("image_url", new JSONObject().put("url", imageDataUrl)));
        }
        JSONArray msgs = new JSONArray();
        msgs.put(new JSONObject().put("role", "system").put("content", sysPrompt));
        msgs.put(new JSONObject().put("role", "user").put("content", uContent));
        JSONObject body = new JSONObject()
                .put("model", model)
                .put("temperature", 0.4)
                .put("response_format", new JSONObject().put("type", "json_object"))
                .put("messages", msgs);
        Map<String, String> hdr = new HashMap<>();
        hdr.put("Authorization", "Bearer " + apiKey);
        JSONObject resp = postJson(baseUrl + "/chat/completions", body.toString(), hdr);
        return resp.getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content");
    }

    private JSONObject postJson(String urlStr, String jsonBody, Map<String, String> extraHeaders) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(35000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        if (extraHeaders != null) {
            for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                conn.setRequestProperty(e.getKey(), e.getValue());
            }
        }
        try (OutputStream os = conn.getOutputStream()) {
            os.write(jsonBody.getBytes(StandardCharsets.UTF_8));
        }
        int code = conn.getResponseCode();
        InputStream stream = code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream();
        String txt = stream != null ? new String(readAllBytes(stream), StandardCharsets.UTF_8) : "";
        if (code < 200 || code >= 300) {
            throw new IOException("KI-API Fehler (" + code + "): " + txt.substring(0, Math.min(txt.length(), 180)));
        }
        return new JSONObject(txt);
    }

    private static JSONObject extractJson(String text) throws Exception {
        String s = text == null ? "" : text.trim();
        int start = s.indexOf('{');
        int end = s.lastIndexOf('}');
        if (start >= 0 && end > start) {
            return new JSONObject(s.substring(start, end + 1));
        }
        throw new IllegalArgumentException("KI-Antwort enthielt kein gültiges JSON.");
    }

    private static String defaultModel(String provider, boolean vision) {
        if ("openai".equals(provider)) return vision ? "gpt-4o" : "gpt-4o-mini";
        if ("anthropic".equals(provider)) return "claude-3-5-sonnet-latest";
        if ("custom".equals(provider)) return "gpt-4o-mini";
        return "gemini-2.5-flash";
    }

    private static String maskKey(String key) {
        if (key == null || key.isEmpty()) return "";
        if (key.length() <= 8) return "••••";
        return key.substring(0, 4) + "••••" + key.substring(key.length() - 4);
    }

    private static String safeSlug(String s) {
        if (s == null) return "";
        String clean = s.toLowerCase(Locale.US).replaceAll("[^a-z0-9_-]", "-").replaceAll("-+", "-").replaceAll("^-|-$", "");
        return clean.length() > 80 ? clean.substring(0, 80) : clean;
    }

    private static String isoNow() {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date());
    }

    private static String mimeFor(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        return "application/octet-stream";
    }

    private static void sendJson(OutputStream out, int status, String json) throws IOException {
        sendBytes(out, status, "application/json; charset=utf-8", json.getBytes(StandardCharsets.UTF_8), "no-store");
    }

    private static void sendText(OutputStream out, int status, String text) throws IOException {
        sendBytes(out, status, "text/plain; charset=utf-8", text.getBytes(StandardCharsets.UTF_8), "no-store");
    }

    private static void sendBytes(OutputStream out, int status, String mime, byte[] data, String cache) throws IOException {
        String statusText = status == 200 ? "OK" : status == 201 ? "Created" : status == 400 ? "Bad Request"
                : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : "Error";
        String header = "HTTP/1.1 " + status + " " + statusText + "\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + data.length + "\r\n"
                + "Cache-Control: " + cache + "\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.write(data);
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') baos.write(b);
        }
        if (b == -1 && baos.size() == 0) return null;
        return baos.toString("UTF-8");
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] buf = new byte[len];
        int off = 0;
        while (off < len) {
            int r = in.read(buf, off, len - off);
            if (r < 0) break;
            off += r;
        }
        return buf;
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int r;
        while ((r = in.read(buf)) != -1) baos.write(buf, 0, r);
        return baos.toByteArray();
    }

    private static String readFileString(File f) throws IOException {
        try (InputStream is = new FileInputStream(f)) {
            return new String(readAllBytes(is), StandardCharsets.UTF_8);
        }
    }

    private static void writeFileString(File f, String content) throws IOException {
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        }
    }
}
