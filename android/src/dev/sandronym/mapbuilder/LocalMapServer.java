package dev.sandronym.mapbuilder;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONException;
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
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Embedded localhost HTTP server for MapBuilder Android.
 * Serves ES modules from APK assets cleanly (no file:// CORS restrictions)
 * and implements local project/style/config storage + AI/OSM HTTPS gateways.
 */
public final class LocalMapServer {
    private static final String PREFS_NAME = "mapbuilder_ai_config";
    private static final int MAX_BODY_BYTES = 18 * 1024 * 1024;
    private static final int MAX_LINE_BYTES = 8192;
    private static final int MAX_HEADERS = 100;
    private static final int MAX_NOTE_LENGTH = 4000;
    private static final int MAX_ATTACHMENTS = 6;

    private final Context context;
    private final AssetManager assets;
    private final File projectsDir;
    private final File stylesDir;
    private final File hausmeisterDir;
    private final File hausmeisterFile;
    private final Object hausmeisterLock = new Object();
    private final ExecutorService pool = Executors.newFixedThreadPool(6);
    private final Set<Socket> clientSockets = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final String token = UUID.randomUUID().toString();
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

    public String getToken() {
        return token;
    }

    public int start() throws IOException {
        serverSocket = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
        port = serverSocket.getLocalPort();
        running = true;
        pool.execute(() -> {
            while (running) {
                try {
                    final Socket client = serverSocket.accept();
                    if (!running) {
                        try { client.close(); } catch (IOException ignored) {}
                        break;
                    }
                    clientSockets.add(client);
                    try {
                        pool.execute(() -> handleClient(client));
                    } catch (Exception rejected) {
                        clientSockets.remove(client);
                        try { client.close(); } catch (IOException ignored) {}
                    }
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
        List<Socket> open = new ArrayList<>(clientSockets);
        clientSockets.clear();
        for (Socket s : open) {
            try { s.close(); } catch (IOException ignored) {}
        }
        pool.shutdownNow();
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket;
             BufferedInputStream in = new BufferedInputStream(s.getInputStream());
             OutputStream out = s.getOutputStream()) {
            s.setSoTimeout(30000);

            String requestLine;
            try {
                requestLine = readLine(in, MAX_LINE_BYTES);
            } catch (IOException tooLong) {
                sendJson(out, 431, errorJson("Anfragezeile zu lang."));
                return;
            }
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                sendJson(out, 400, errorJson("Ungültige Anfrage."));
                return;
            }
            String method = parts[0].toUpperCase(Locale.US);
            String rawTarget = parts[1];
            int qIdx = rawTarget.indexOf('?');
            String path;
            try {
                path = URLDecoder.decode(qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget, "UTF-8");
            } catch (IllegalArgumentException badPath) {
                sendJson(out, 400, errorJson("Ungültiger Pfad."));
                return;
            }

            Map<String, String> headers = new HashMap<>();
            int headerCount = 0;
            while (true) {
                String line;
                try {
                    line = readLine(in, MAX_LINE_BYTES);
                } catch (IOException tooLongHeader) {
                    sendJson(out, 431, errorJson("Header-Zeile zu lang."));
                    return;
                }
                if (line == null || line.isEmpty()) break;
                if (++headerCount > MAX_HEADERS) {
                    sendJson(out, 431, errorJson("Zu viele Header."));
                    return;
                }
                int colon = line.indexOf(':');
                if (colon > 0) {
                    headers.put(line.substring(0, colon).trim().toLowerCase(Locale.US), line.substring(colon + 1).trim());
                }
            }

            byte[] body = new byte[0];
            String clStr = headers.get("content-length");
            if (clStr != null) {
                int len;
                try {
                    len = Integer.parseInt(clStr.trim());
                } catch (NumberFormatException nfe) {
                    sendJson(out, 400, errorJson("Ungültige Content-Length."));
                    return;
                }
                if (len < 0) {
                    sendJson(out, 400, errorJson("Ungültige Content-Length."));
                    return;
                }
                if (len > MAX_BODY_BYTES) {
                    sendJson(out, 413, errorJson("Anfrage zu groß."));
                    return;
                }
                if (len > 0) {
                    try {
                        body = readExact(in, len);
                    } catch (IOException incomplete) {
                        sendJson(out, 400, errorJson("Unvollständige Anfrage."));
                        return;
                    }
                }
            }

            if (path.startsWith("/api/")) {
                if (!isApiAuthorized(headers)) {
                    sendJson(out, 403, errorJson("Zugriff verweigert."));
                    return;
                }
                handleApi(method, path, new String(body, StandardCharsets.UTF_8), out);
            } else {
                serveAsset(path, out);
            }
        } catch (Exception e) {
            // Connection closed or malformed request
        } finally {
            clientSockets.remove(socket);
            try { socket.close(); } catch (IOException ignored) {}
        }
    }

    private boolean isApiAuthorized(Map<String, String> headers) {
        String provided = headers.get("x-mapbuilder-token");
        if (provided == null || !token.equals(provided.trim())) return false;
        String origin = headers.get("origin");
        if (origin != null && !origin.isEmpty() && !isLocalOrigin(origin)) return false;
        String referer = headers.get("referer");
        if (referer != null && !referer.isEmpty() && !isLocalOrigin(referer)) return false;
        return true;
    }

    private static boolean isLocalOrigin(String value) {
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (!"http".equalsIgnoreCase(scheme) || host == null) return false;
            return "127.0.0.1".equals(host) || "localhost".equals(host);
        } catch (Exception e) {
            return false;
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
            String cache = assetPath.endsWith(".html") ? "no-cache" : "public, max-age=60";
            sendBytes(out, 200, mimeFor(assetPath), data, cache);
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
                res.put("version", appVersion());
                res.put("versionCode", appVersionCode());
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
                            JSONObject raw = readJsonObjectFile(f);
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
                JSONObject payload = parseJsonBody(bodyStr);
                JSONObject doc = payload.has("document") ? payload.optJSONObject("document") : payload;
                if (doc == null) {
                    sendJson(out, 400, errorJson("Dokument fehlt."));
                    return;
                }
                doc.put("updatedAt", isoNow());
                JSONObject clean = sanitizeMapDocument(doc);
                String slug = safeSlug(clean.optString("id", ""));
                if (slug.isEmpty()) slug = "map-" + Long.toString(System.currentTimeMillis(), 36);
                clean.put("id", slug);
                writeFileString(new File(projectsDir, slug + ".json"), clean.toString(2));
                JSONObject res = new JSONObject();
                res.put("project", clean);
                sendJson(out, 201, res.toString());
                return;
            }

            if (path.startsWith("/api/projects/")) {
                String rawSlug = path.substring("/api/projects/".length());
                if (rawSlug.isEmpty() || rawSlug.contains("/")) {
                    sendJson(out, 400, errorJson("Ungültige Projekt-ID."));
                    return;
                }
                String slug = safeSlug(rawSlug);
                if (slug.isEmpty()) {
                    sendJson(out, 400, errorJson("Ungültige Projekt-ID."));
                    return;
                }
                File target = new File(projectsDir, slug + ".json");
                if ("GET".equals(method)) {
                    if (!target.exists()) {
                        sendJson(out, 404, errorJson("Projekt nicht gefunden."));
                        return;
                    }
                    try {
                        JSONObject clean = sanitizeMapDocument(readJsonObjectFile(target));
                        JSONObject res = new JSONObject();
                        res.put("project", clean);
                        sendJson(out, 200, res.toString());
                    } catch (Exception corrupt) {
                        sendJson(out, 404, errorJson("Projekt nicht gefunden."));
                    }
                    return;
                }
                if ("DELETE".equals(method)) {
                    boolean ok = target.exists() && target.delete();
                    if (ok) sendJson(out, 200, "{\"ok\":true}");
                    else sendJson(out, 404, errorJson("Projekt nicht gefunden."));
                    return;
                }
                sendJson(out, 405, errorJson("Methode nicht erlaubt."));
                return;
            }

            // Custom Styles CRUD
            if ("GET".equals(method) && "/api/styles".equals(path)) {
                JSONArray list = new JSONArray();
                File[] files = stylesDir.listFiles((d, n) -> n.endsWith(".json"));
                if (files != null) {
                    for (File f : files) {
                        try {
                            JSONObject raw = readJsonObjectFile(f);
                            list.put(sanitizeStyleSpec(raw, raw.optString("id", "style")));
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
                JSONObject payload = parseJsonBody(bodyStr);
                JSONObject st = payload.has("style") ? payload.optJSONObject("style") : payload;
                if (st == null) {
                    sendJson(out, 400, errorJson("Stil fehlt."));
                    return;
                }
                JSONObject clean = sanitizeStyleSpec(st, st.optString("id", ""));
                String slug = safeSlug(clean.optString("id", ""));
                if (slug.isEmpty()) slug = "style-" + Long.toString(System.currentTimeMillis(), 36);
                clean.put("id", slug);
                clean.put("builtin", false);
                writeFileString(new File(stylesDir, slug + ".json"), clean.toString(2));
                JSONObject res = new JSONObject();
                res.put("style", clean);
                sendJson(out, 201, res.toString());
                return;
            }

            if ("DELETE".equals(method) && path.startsWith("/api/styles/")) {
                String rawSlug = path.substring("/api/styles/".length());
                if (rawSlug.isEmpty() || rawSlug.contains("/")) {
                    sendJson(out, 400, errorJson("Ungültige Stil-ID."));
                    return;
                }
                String slug = safeSlug(rawSlug);
                if (slug.isEmpty()) {
                    sendJson(out, 400, errorJson("Ungültige Stil-ID."));
                    return;
                }
                File target = new File(stylesDir, slug + ".json");
                boolean ok = target.exists() && target.delete();
                if (ok) sendJson(out, 200, "{\"ok\":true}");
                else sendJson(out, 404, errorJson("Stil konnte nicht gelöscht werden."));
                return;
            }

            // API Config
            if ("GET".equals(method) && "/api/config".equals(path)) {
                sendJson(out, 200, getPublicConfig().toString());
                return;
            }

            if ("POST".equals(method) && "/api/config".equals(path)) {
                JSONObject patch = parseJsonBody(bodyStr);
                saveConfig(patch);
                sendJson(out, 200, getPublicConfig().toString());
                return;
            }

            // AI Gateways
            if ("POST".equals(method) && "/api/ai/test".equals(path)) {
                JSONObject patch = parseJsonBody(bodyStr);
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
                JSONObject reqJson = parseJsonBody(bodyStr);
                String prompt = reqJson.optString("prompt", "").trim();
                if (prompt.isEmpty()) {
                    sendJson(out, 400, errorJson("Prompt fehlt."));
                    return;
                }
                JSONObject cfg = mergeWithStoredConfig(null);
                String sys = "Du bist ein Meister-Kartograph. Erstelle ein valides JSON-Objekt im Format MapDocument v1 mit width: 1200, height: 720, polygons, polylines, points, labels, ornaments. Alle Koordinaten innerhalb [40..1160]x[40..680]. Gib ausschließlich JSON zurück.";
                JSONObject doc = sanitizeMapDocument(extractJson(callLlm(cfg, sys, "Karte erstellen: " + prompt, null, false)));
                doc.put("source", "text_ai");
                JSONObject res = new JSONObject();
                res.put("document", doc);
                sendJson(out, 200, res.toString());
                return;
            }

            if ("POST".equals(method) && "/api/ai/image-to-map".equals(path)) {
                JSONObject reqJson = parseJsonBody(bodyStr);
                String img = reqJson.optString("imageDataUrl", "");
                String mode = reqJson.optString("mode", "atlas_photo");
                if (img.isEmpty()) {
                    sendJson(out, 400, errorJson("Bild fehlt."));
                    return;
                }
                JSONObject cfg = mergeWithStoredConfig(null);
                String sys = "Analysiere dieses Kartenbild (Modus: " + mode + ") und extrahiere Landmassen, Seen, Wälder, Gebirgskämme, Flüsse, Straßen, Städte, Burgen, Gipfel und Beschriftungen als MapDocument v1 JSON (width:1200,height:720). Gib ausschließlich JSON zurück.";
                JSONObject doc = sanitizeMapDocument(extractJson(callLlm(cfg, sys, "Extrahiere alle geographischen Vektorelemente.", img, true)));
                doc.put("source", "image_ai");
                JSONObject res = new JSONObject();
                res.put("document", doc);
                sendJson(out, 200, res.toString());
                return;
            }

            if ("POST".equals(method) && "/api/ai/analyze-style".equals(path)) {
                JSONObject reqJson = parseJsonBody(bodyStr);
                String img = reqJson.optString("imageDataUrl", "");
                if (img.isEmpty()) {
                    sendJson(out, 400, errorJson("Bild fehlt."));
                    return;
                }
                JSONObject cfg = mergeWithStoredConfig(null);
                String sys = "Du bist ein Kartographie-Stilanalyst. Analysiere das Referenzkarten-Design und gib ausschließlich ein StyleSpec v1 JSON mit name, description, palette, texture, coastline, mountains, forests, ornaments und deutscher analysis (berge, fluesse, waelder, meere, seen, staedte, burgen, vegetation, schnee, typografie, rahmen) zurück.";
                String styleId = "ai-style-" + Long.toString(System.currentTimeMillis(), 36);
                JSONObject st = sanitizeStyleSpec(extractJson(callLlm(cfg, sys, "Analysiere den Stil dieser Referenzkarte als StyleSpec JSON.", img, true)), styleId);
                st.put("id", styleId);
                st.put("builtin", false);
                st.put("referenceNote", "Analysiert via KI-Vision (" + cfg.optString("provider") + ").");
                JSONObject res = new JSONObject();
                res.put("style", st);
                sendJson(out, 200, res.toString());
                return;
            }

            // OSM Overpass extractor
            if ("POST".equals(method) && "/api/osm/extract".equals(path)) {
                JSONObject bbox = parseJsonBody(bodyStr);
                sendJson(out, 200, handleOsmExtract(bbox).toString());
                return;
            }

            // Hausmeister & Troubles endpoints
            if (path.startsWith("/api/hausmeister")) {
                handleHausmeisterApi(method, path, bodyStr, out);
                return;
            }

            sendJson(out, 404, errorJson("Unbekannter API-Endpunkt."));
        } catch (JSONException jsonError) {
            sendJson(out, 400, errorJson("Ungültiges JSON."));
        } catch (Exception e) {
            String msg = e.getMessage();
            if (msg == null || msg.trim().isEmpty()) msg = "Serverfehler";
            sendJson(out, 500, errorJson(msg.length() > 300 ? msg.substring(0, 300) : msg));
        }
    }

    private static JSONObject parseJsonBody(String bodyStr) throws JSONException {
        return new JSONObject(bodyStr == null || bodyStr.trim().isEmpty() ? "{}" : bodyStr);
    }

    private void handleHausmeisterApi(String method, String path, String bodyStr, OutputStream out) throws Exception {
        synchronized (hausmeisterLock) {
            JSONObject store = readHausmeisterStore();
            if ("GET".equals(method) && "/api/hausmeister".equals(path)) {
                sendJson(out, 200, store.toString());
                return;
            }
            if ("POST".equals(method) && "/api/hausmeister/entries".equals(path)) {
                JSONObject body = parseJsonBody(bodyStr);
                String text = limitStr(body.optString("text", "").trim(), MAX_NOTE_LENGTH);
                JSONArray rawAtts = body.optJSONArray("attachments");
                JSONArray cleanAtts = new JSONArray();
                if (rawAtts != null) {
                    for (int i = 0; i < Math.min(rawAtts.length(), MAX_ATTACHMENTS); i++) {
                        JSONObject a = rawAtts.optJSONObject(i);
                        if (a != null && a.optString("dataUrl", "").startsWith("data:image/")) {
                            cleanAtts.put(new JSONObject()
                                    .put("name", limitStr(a.optString("name", "screenshot.png"), 120))
                                    .put("mimeType", limitStr(a.optString("mimeType", "image/png"), 60))
                                    .put("dataUrl", a.optString("dataUrl")));
                        }
                    }
                }
                if (text.isEmpty() && cleanAtts.length() == 0) {
                    sendJson(out, 400, errorJson("Notiz oder Screenshot erforderlich."));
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
                        .put("screen", limitStr(body.optString("screen", "App").trim(), 120))
                        .put("text", text.isEmpty() ? "(Screenshot angehängt)" : text)
                        .put("attachments", cleanAtts);
                entries.put(entry);
                writeHausmeisterStore(store);
                sendJson(out, 201, new JSONObject().put("entry", entry).put("state", store).toString());
                return;
            }
            if (path.startsWith("/api/hausmeister/entries/")) {
                String rawId = path.substring("/api/hausmeister/entries/".length());
                long targetId;
                try {
                    targetId = Long.parseLong(rawId.trim());
                } catch (NumberFormatException nfe) {
                    sendJson(out, 400, errorJson("Ungültige Notiz-ID."));
                    return;
                }
                if (targetId <= 0) {
                    sendJson(out, 400, errorJson("Ungültige Notiz-ID."));
                    return;
                }
                JSONArray entries = store.getJSONArray("entries");
                if ("PUT".equals(method)) {
                    JSONObject body = parseJsonBody(bodyStr);
                    String text = limitStr(body.optString("text", "").trim(), MAX_NOTE_LENGTH);
                    if (text.isEmpty()) {
                        sendJson(out, 400, errorJson("Text darf nicht leer sein."));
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
                        sendJson(out, 404, errorJson("Notiz nicht gefunden."));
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
                        sendJson(out, 404, errorJson("Notiz nicht gefunden."));
                        return;
                    }
                    store.put("entries", next);
                    writeHausmeisterStore(store);
                    sendJson(out, 200, new JSONObject().put("ok", true).put("state", store).toString());
                    return;
                }
                sendJson(out, 405, errorJson("Methode nicht erlaubt."));
                return;
            }
            if ("POST".equals(method) && "/api/hausmeister/troubles".equals(path)) {
                JSONObject body = parseJsonBody(bodyStr);
                JSONArray troubles = store.getJSONArray("troubles");
                long maxId = 0;
                for (int i = 0; i < troubles.length(); i++) {
                    maxId = Math.max(maxId, troubles.getJSONObject(i).optLong("id", 0));
                }
                JSONObject t = new JSONObject()
                        .put("id", maxId + 1)
                        .put("created_at", System.currentTimeMillis())
                        .put("source", limitStr(body.optString("source", "App"), 160))
                        .put("category", limitStr(body.optString("category", "APP_ERROR"), 60))
                        .put("user_message", limitStr(body.optString("userMessage", ""), 800))
                        .put("assistant_reply", limitStr(body.optString("assistantReply", ""), 800))
                        .put("reason", limitStr(body.optString("reason", ""), 400));
                troubles.put(t);
                while (troubles.length() > 200) troubles.remove(0);
                writeHausmeisterStore(store);
                sendJson(out, 201, new JSONObject().put("entry", t).put("state", store).toString());
                return;
            }
            if ("POST".equals(method) && "/api/hausmeister/clear".equals(path)) {
                JSONObject body = parseJsonBody(bodyStr);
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
                JSONObject body = parseJsonBody(bodyStr);
                if (body.has("showReplies")) store.put("showReplies", body.optBoolean("showReplies", true));
                writeHausmeisterStore(store);
                sendJson(out, 200, store.toString());
                return;
            }
            sendJson(out, 404, errorJson("Unbekannter Hausmeister-Endpunkt."));
        }
    }

    private JSONObject readHausmeisterStore() {
        try {
            if (hausmeisterFile.exists()) {
                JSONObject raw = readJsonObjectFile(hausmeisterFile);
                if (!raw.has("entries") || raw.optJSONArray("entries") == null) raw.put("entries", new JSONArray());
                if (!raw.has("troubles") || raw.optJSONArray("troubles") == null) raw.put("troubles", new JSONArray());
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
            if (!Double.isFinite(south) || !Double.isFinite(west) || !Double.isFinite(north) || !Double.isFinite(east)) {
                throw new IllegalArgumentException("Ungültige Bounding-Box.");
            }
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
            conn.setRequestProperty("User-Agent", "MapBuilderAndroid/1.2");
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

    private String appVersion() {
        try {
            PackageInfo pi = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            if (pi.versionName != null && !pi.versionName.isEmpty()) return pi.versionName;
        } catch (Exception ignored) {
        }
        return "1.2.0";
    }

    @SuppressWarnings("deprecation")
    private int appVersionCode() {
        try {
            PackageInfo pi = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return pi.versionCode;
        } catch (Exception ignored) {
            return 3;
        }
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
        String txt;
        if (stream != null) {
            try (InputStream is = stream) {
                txt = new String(readAllBytes(is), StandardCharsets.UTF_8);
            }
        } else {
            txt = "";
        }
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

    // ---------- Sanitizers for untrusted/AI JSON ----------

    private static Map<String, String> defaultPalette() {
        Map<String, String> p = new LinkedHashMap<>();
        p.put("oceanBase", "#d8c59d");
        p.put("oceanDeep", "#c2a778");
        p.put("oceanVignette", "#9e7c4d");
        p.put("landBase", "#e4d4ae");
        p.put("landInnerShade", "#ceb382");
        p.put("ink", "#21160d");
        p.put("inkSoft", "#4c3823");
        p.put("inkMuted", "#6f5538");
        p.put("river", "#322316");
        p.put("riverFill", "#cdb88b");
        p.put("lakeFill", "#cbb487");
        p.put("forestWash", "#b59f6a");
        p.put("forestDarkWash", "#9c8653");
        p.put("forestCanopy", "#dfd0a9");
        p.put("forestShadow", "#3f2e1b");
        p.put("mountainLight", "#e9dbb8");
        p.put("mountainShadow", "#23160c");
        p.put("mountainMid", "#684f32");
        p.put("snow", "#f4eee0");
        p.put("desert", "#dec48a");
        p.put("wasteland", "#9e845d");
        p.put("grassland", "#d2c897");
        p.put("marsh", "#aba075");
        p.put("road", "#5c3c22");
        p.put("border", "#7e3622");
        p.put("seaRoute", "#5b4b38");
        p.put("halo", "rgba(232, 217, 181, 0.78)");
        p.put("cartoucheFill", "#e1cf9f");
        p.put("cartoucheAccent", "#8e6d41");
        p.put("gridLine", "rgba(76, 56, 35, 0.14)");
        return p;
    }

    private static JSONObject sanitizeStyleSpec(JSONObject raw, String fallbackId) {
        JSONObject out = new JSONObject();
        try {
            JSONObject src = raw != null ? raw : new JSONObject();
            String id = safeSlug(src.optString("id", ""));
            if (id.isEmpty()) {
                String fb = safeSlug(fallbackId == null ? "" : fallbackId);
                id = fb.isEmpty() ? "style-" + Long.toString(System.currentTimeMillis(), 36) : fb;
            }
            String name = limitStr(src.optString("name", "Eigener Stil"), 120);
            if (name.trim().isEmpty()) name = "Eigener Stil";
            String shortName = limitStr(src.optString("shortName", ""), 30);
            if (shortName.trim().isEmpty()) shortName = name.substring(0, Math.min(22, name.length()));
            out.put("id", id);
            out.put("name", name);
            out.put("shortName", shortName);
            out.put("builtin", false);
            out.put("description", limitStr(src.optString("description", ""), 600));
            out.put("referenceNote", limitStr(src.optString("referenceNote", ""), 400));

            JSONObject palette = new JSONObject();
            JSONObject rawPalette = src.optJSONObject("palette");
            for (Map.Entry<String, String> e : defaultPalette().entrySet()) {
                String val = e.getValue();
                if (rawPalette != null) {
                    String given = rawPalette.optString(e.getKey(), "");
                    if (!given.isEmpty() && given.length() <= 80) val = given;
                }
                palette.put(e.getKey(), val);
            }
            out.put("palette", palette);

            String[] sections = {"texture", "coastline", "mountains", "forests", "rivers", "typography", "ornaments", "analysis"};
            for (String sec : sections) {
                JSONObject obj = src.optJSONObject(sec);
                out.put(sec, obj != null ? new JSONObject(obj.toString()) : new JSONObject());
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    private static JSONObject sanitizeMapDocument(JSONObject raw) {
        JSONObject out = new JSONObject();
        try {
            JSONObject src = raw != null ? raw : new JSONObject();
            int width = clampInt(src.optInt("width", 1200), 200, 4096);
            int height = clampInt(src.optInt("height", 720), 150, 4096);
            String id = safeSlug(src.optString("id", ""));
            if (id.isEmpty()) id = "map-" + Long.toString(System.currentTimeMillis(), 36);
            String title = limitStr(src.optString("title", "Unbenannt"), 160);
            if (title.trim().isEmpty()) title = "Unbenannt";

            out.put("version", 1);
            out.put("id", id);
            out.put("title", title);
            out.put("subtitle", limitStr(src.optString("subtitle", ""), 240));
            out.put("seed", src.optInt("seed", 4201));
            out.put("source", limitStr(src.optString("source", "manual"), 40));
            out.put("width", width);
            out.put("height", height);
            String styleId = limitStr(src.optString("styleId", "tolkien-parchment"), 80);
            if (styleId.trim().isEmpty()) styleId = "tolkien-parchment";
            out.put("styleId", styleId);
            out.put("filters", copyObject(src.optJSONObject("filters")));
            out.put("layersVisible", copyObject(src.optJSONObject("layersVisible")));

            JSONArray polys = new JSONArray();
            JSONArray rawPolys = src.optJSONArray("polygons");
            if (rawPolys != null) {
                int n = Math.min(rawPolys.length(), 600);
                for (int i = 0; i < n; i++) {
                    JSONObject p = rawPolys.optJSONObject(i);
                    if (p == null) continue;
                    JSONArray pts = sanitizePoints(p.optJSONArray("points"), 3, 2500, width, height);
                    if (pts.length() < 3) continue;
                    polys.put(new JSONObject()
                            .put("id", limitStr(p.optString("id", ""), 80))
                            .put("kind", limitStr(p.optString("kind", "landmass"), 40))
                            .put("name", limitStr(p.optString("name", ""), 160))
                            .put("seed", p.optInt("seed", 0))
                            .put("points", pts)
                            .put("props", copyObject(p.optJSONObject("props"))));
                }
            }
            out.put("polygons", polys);

            JSONArray lines = new JSONArray();
            JSONArray rawLines = src.optJSONArray("polylines");
            if (rawLines != null) {
                int n = Math.min(rawLines.length(), 600);
                for (int i = 0; i < n; i++) {
                    JSONObject l = rawLines.optJSONObject(i);
                    if (l == null) continue;
                    JSONArray pts = sanitizePoints(l.optJSONArray("points"), 2, 2500, width, height);
                    if (pts.length() < 2) continue;
                    lines.put(new JSONObject()
                            .put("id", limitStr(l.optString("id", ""), 80))
                            .put("kind", limitStr(l.optString("kind", "river"), 40))
                            .put("name", limitStr(l.optString("name", ""), 160))
                            .put("seed", l.optInt("seed", 0))
                            .put("points", pts)
                            .put("props", copyObject(l.optJSONObject("props"))));
                }
            }
            out.put("polylines", lines);

            JSONArray points = new JSONArray();
            JSONArray rawPoints = src.optJSONArray("points");
            if (rawPoints != null) {
                int n = Math.min(rawPoints.length(), 800);
                for (int i = 0; i < n; i++) {
                    JSONObject pt = rawPoints.optJSONObject(i);
                    if (pt == null) continue;
                    double x = finite(pt.optDouble("x", Double.NaN), Double.NaN);
                    double y = finite(pt.optDouble("y", Double.NaN), Double.NaN);
                    if (Double.isNaN(x) || Double.isNaN(y)) continue;
                    points.put(new JSONObject()
                            .put("id", limitStr(pt.optString("id", ""), 80))
                            .put("kind", limitStr(pt.optString("kind", "city"), 40))
                            .put("name", limitStr(pt.optString("name", ""), 160))
                            .put("x", clampDouble(x, -width * 0.25, width * 1.25))
                            .put("y", clampDouble(y, -height * 0.25, height * 1.25))
                            .put("seed", pt.optInt("seed", 0))
                            .put("props", copyObject(pt.optJSONObject("props"))));
                }
            }
            out.put("points", points);

            JSONArray labels = new JSONArray();
            JSONArray rawLabels = src.optJSONArray("labels");
            if (rawLabels != null) {
                int n = Math.min(rawLabels.length(), 400);
                for (int i = 0; i < n; i++) {
                    JSONObject lb = rawLabels.optJSONObject(i);
                    if (lb == null) continue;
                    String text = limitStr(lb.optString("text", "").trim(), 200);
                    if (text.isEmpty()) continue;
                    JSONObject nl = new JSONObject()
                            .put("id", limitStr(lb.optString("id", ""), 80))
                            .put("text", text)
                            .put("role", limitStr(lb.optString("role", "region"), 30))
                            .put("x", clampDouble(lb.optDouble("x", width / 2.0), -width * 0.25, width * 1.25))
                            .put("y", clampDouble(lb.optDouble("y", height / 2.0), -height * 0.25, height * 1.25))
                            .put("fontSize", clampDouble(lb.optDouble("fontSize", 16), 6, 96))
                            .put("tracking", clampDouble(lb.optDouble("tracking", 2.5), -5, 30))
                            .put("italic", lb.optBoolean("italic", false))
                            .put("rotation", clampDouble(lb.optDouble("rotation", 0), -360, 360));
                    JSONArray path = sanitizePoints(lb.optJSONArray("path"), 2, 600, width, height);
                    if (path.length() >= 2) nl.put("path", path);
                    labels.put(nl);
                }
            }
            out.put("labels", labels);

            JSONObject rawOrn = src.optJSONObject("ornaments");
            JSONObject orn = copyObject(rawOrn);
            if (!orn.has("border")) orn.put("border", true);
            JSONObject cart = orn.optJSONObject("cartouche");
            if (cart == null) cart = new JSONObject();
            if (!cart.has("title")) cart.put("title", title);
            if (!cart.has("subtitle")) cart.put("subtitle", out.optString("subtitle"));
            orn.put("cartouche", cart);
            JSONObject compass = orn.optJSONObject("compass");
            if (compass == null) compass = new JSONObject();
            if (!compass.has("visible")) compass.put("visible", true);
            orn.put("compass", compass);
            JSONObject scaleBar = orn.optJSONObject("scaleBar");
            if (scaleBar == null) scaleBar = new JSONObject();
            orn.put("scaleBar", scaleBar);
            out.put("ornaments", orn);

            JSONObject override = src.optJSONObject("styleOverride");
            if (override != null) {
                out.put("styleOverride", sanitizeStyleSpec(override, styleId));
            }
            out.put("updatedAt", src.optString("updatedAt", isoNow()));
        } catch (Exception ignored) {
        }
        return out;
    }

    private static JSONArray sanitizePoints(JSONArray raw, int minCount, int maxCount, int width, int height) {
        JSONArray out = new JSONArray();
        if (raw == null) return out;
        int n = Math.min(raw.length(), maxCount);
        for (int i = 0; i < n; i++) {
            Object item = raw.opt(i);
            double x = Double.NaN;
            double y = Double.NaN;
            if (item instanceof JSONArray) {
                JSONArray pair = (JSONArray) item;
                if (pair.length() >= 2) {
                    x = finite(pair.optDouble(0, Double.NaN), Double.NaN);
                    y = finite(pair.optDouble(1, Double.NaN), Double.NaN);
                }
            } else if (item instanceof JSONObject) {
                JSONObject pair = (JSONObject) item;
                x = finite(pair.optDouble("x", Double.NaN), Double.NaN);
                y = finite(pair.optDouble("y", Double.NaN), Double.NaN);
            }
            if (Double.isNaN(x) || Double.isNaN(y)) continue;
            try {
                out.put(new JSONArray()
                        .put(clampDouble(x, -width * 0.25, width * 1.25))
                        .put(clampDouble(y, -height * 0.25, height * 1.25)));
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static JSONObject copyObject(JSONObject src) {
        if (src == null) return new JSONObject();
        try {
            return new JSONObject(src.toString());
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static double finite(double value, double fallback) {
        return Double.isFinite(value) ? value : fallback;
    }

    private static double clampDouble(double value, double min, double max) {
        double v = Double.isFinite(value) ? value : 0;
        return Math.max(min, Math.min(max, Math.round(v * 10.0) / 10.0));
    }

    private static int clampInt(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    private static String limitStr(String value, int maxLen) {
        if (value == null) return "";
        String v = value;
        return v.length() > maxLen ? v.substring(0, maxLen) : v;
    }

    // ---------- Utilities ----------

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
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".txt")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }

    private static String errorJson(String message) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("error", message == null || message.isEmpty() ? "Fehler" : message);
        } catch (Exception ignored) {
        }
        return obj.toString();
    }

    private static void sendJson(OutputStream out, int status, String json) throws IOException {
        sendBytes(out, status, "application/json; charset=utf-8", json.getBytes(StandardCharsets.UTF_8), "no-store");
    }

    private static void sendText(OutputStream out, int status, String text) throws IOException {
        sendBytes(out, status, "text/plain; charset=utf-8", text.getBytes(StandardCharsets.UTF_8), "no-store");
    }

    private static String statusText(int status) {
        switch (status) {
            case 200: return "OK";
            case 201: return "Created";
            case 400: return "Bad Request";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 413: return "Payload Too Large";
            case 431: return "Request Header Fields Too Large";
            case 500: return "Internal Server Error";
            default: return "Error";
        }
    }

    private static void sendBytes(OutputStream out, int status, String mime, byte[] data, String cache) throws IOException {
        String header = "HTTP/1.1 " + status + " " + statusText(status) + "\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + data.length + "\r\n"
                + "Cache-Control: " + cache + "\r\n"
                + "X-Content-Type-Options: nosniff\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.write(data);
        out.flush();
    }

    private static String readLine(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        boolean any = false;
        int b;
        while ((b = in.read()) != -1) {
            any = true;
            if (b == '\n') break;
            if (b != '\r') {
                if (baos.size() >= maxBytes) throw new IOException("line-too-long");
                baos.write(b);
            }
        }
        if (!any) return null;
        return new String(baos.toByteArray(), StandardCharsets.UTF_8);
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] buf = new byte[len];
        int off = 0;
        while (off < len) {
            int r = in.read(buf, off, len - off);
            if (r < 0) throw new IOException("unexpected end of stream");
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

    private static JSONObject readJsonObjectFile(File f) throws Exception {
        String content = readFileString(f);
        try {
            return new JSONObject(content);
        } catch (JSONException corrupt) {
            File parent = f.getAbsoluteFile().getParentFile();
            if (parent != null) {
                File backup = new File(parent, f.getName() + ".corrupt-" + System.currentTimeMillis());
                try {
                    f.renameTo(backup);
                } catch (Exception ignored) {
                }
            }
            throw corrupt;
        }
    }

    private static void writeFileString(File f, String content) throws IOException {
        File abs = f.getAbsoluteFile();
        File parent = abs.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        byte[] data = content.getBytes(StandardCharsets.UTF_8);
        File tmp = new File(parent, abs.getName() + ".tmp-" + System.nanoTime());
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(data);
            fos.flush();
            try { fos.getFD().sync(); } catch (IOException ignored) {}
        }
        boolean moved = tmp.renameTo(abs);
        if (!moved && abs.exists()) {
            File old = new File(parent, abs.getName() + ".old-" + System.nanoTime());
            if (abs.renameTo(old)) {
                moved = tmp.renameTo(abs);
                if (moved) {
                    if (!old.delete()) old.deleteOnExit();
                } else {
                    if (!old.renameTo(abs)) {
                        // best effort restore
                    }
                }
            }
        }
        if (!moved) {
            try (FileOutputStream fos = new FileOutputStream(abs)) {
                fos.write(data);
                fos.flush();
                try { fos.getFD().sync(); } catch (IOException ignored) {}
            }
            if (!tmp.delete()) tmp.deleteOnExit();
        }
    }
}
