package com.kmemory.app;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Log;
import android.util.Xml;
import android.view.KeyEvent;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.GZIPInputStream;

/**
 * 知识点记忆助手（安卓版）
 * 外壳：加载内置网页应用，并提供文件选择与 Excel/CSV 解析能力。
 */
public class MainActivity extends Activity {

    private static final int REQ_IMPORT = 1001;
    private static final int REQ_EXPORT = 1002;
    private WebView web;
    private boolean importPending = false;
    private boolean exportPending = false;
    private String exportName = "";
    private String exportContent = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setMediaPlaybackRequiresUserGesture(false);

        WebView.setWebContentsDebuggingEnabled(true);
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                Log.d("KMWeb", cm.message() + " @ " + cm.lineNumber());
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.loadUrl("file:///android_asset/www/index.html");
    }

    private class Bridge {
        @JavascriptInterface
        public void pickImport() {
            importPending = true;
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "text/csv",
                    "text/plain",
                    "application/octet-stream",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            });
            startActivityForResult(i, REQ_IMPORT);
        }

        /** 抓取网页/搜索：异步回调 cb(json)，json = {code, body} 或 {error} */
        @JavascriptInterface
        public void httpGet(String url, String cb) {
            net(url, "GET", null, cb);
        }

        /** 调用 AI 接口：异步回调 cb(json)，json = {code, body} 或 {error} */
        @JavascriptInterface
        public void httpPost(String url, String body, String cb) {
            net(url, "POST", body, cb);
        }

        /** 导出 CSV：拉起系统“保存到”对话框，结果回传 KM_GRAB.onExportResult */
        @JavascriptInterface
        public void saveCsv(String name, String content) {
            if (name == null || content == null || name.trim().isEmpty()) {
                notifyExport(false);
                return;
            }
            exportName = name;
            exportContent = content;
            try {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("text/csv");
                i.putExtra(Intent.EXTRA_TITLE, name);
                startActivityForResult(i, REQ_EXPORT);
            } catch (Exception e) {
                Log.w("KMWeb", "saveCsv fail", e);
                notifyExport(false);
            }
        }
    }

    private void net(final String url, final String method, final String body,
                     final String cb) {
        if (url == null || url.trim().isEmpty()) {
            jsCallback(cb, "{\"error\":\"empty url\"}");
            return;
        }
        final WebView w = web;
        new Thread(() -> {
            String result;
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000);
                conn.setRequestMethod(method);
                conn.setRequestProperty("User-Agent",
                        "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 "
                        + "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
                conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8");
                conn.setRequestProperty("Accept-Encoding", "gzip");
                if ("POST".equals(method) && body != null) {
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json");
                    OutputStream os = conn.getOutputStream();
                    os.write(body.getBytes("UTF-8"));
                    os.close();
                }
                int code = conn.getResponseCode();
                InputStream raw = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                InputStream in = raw;
                if ("gzip".equalsIgnoreCase(conn.getContentEncoding())) {
                    in = new GZIPInputStream(raw);
                }
                String text = in != null ? readAllText(in) : "";
                if (in != null) {
                    try {
                        in.close();
                    } catch (Exception ignored) {
                    }
                }
                conn.disconnect();
                result = "{\"code\":" + code + ",\"body\":" + JSONObject.quote(text) + "}";
            } catch (Exception e) {
                result = "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
            }
            final String res = result;
            if (w != null) {
                w.post(() -> jsCallback(cb, res));
            }
        }).start();
    }

    private void jsCallback(String cb, String json) {
        if (web == null || cb == null || cb.isEmpty()) {
            return;
        }
        try {
            web.evaluateJavascript(
                    "window.__kmcb && window.__kmcb(" + JSONObject.quote(cb) + ", " + json + ")",
                    null);
        } catch (Exception ignored) {
        }
    }

    private void notifyExport(boolean ok) {
        if (web != null) {
            web.evaluateJavascript(
                    "window.KM_GRAB && KM_GRAB.onExportResult(" + ok + ")", null);
        }
    }

    private static String readAllText(InputStream in) throws Exception {
        return tryDecode(readAll(in));
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_IMPORT && importPending) {
            importPending = false;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                final Uri uri = data.getData();
                final String name = queryName(uri);
                new Thread(() -> {
                    final String json = parseImport(uri, name);
                    runOnUiThread(() -> web.evaluateJavascript(
                            "window.KM && KM.onImportResult(" + json + ")", null));
                }).start();
            } else {
                web.evaluateJavascript("window.KM && KM.onImportResult(null)", null);
            }
            return;
        }
        if (requestCode == REQ_EXPORT && exportPending) {
            exportPending = false;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri uri = data.getData();
                try {
                    OutputStream os = getContentResolver().openOutputStream(uri);
                    if (os != null) {
                        os.write(exportContent.getBytes("UTF-8"));
                        os.close();
                        notifyExport(true);
                    } else {
                        notifyExport(false);
                    }
                } catch (Exception e) {
                    Log.w("KMWeb", "export fail", e);
                    notifyExport(false);
                }
            } else {
                notifyExport(false);
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private String queryName(Uri uri) {
        try {
            Cursor c = getContentResolver().query(uri, null, null, null, null);
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return c.getString(idx);
            }
            if (c != null) c.close();
        } catch (Exception ignored) {
        }
        String last = uri.getLastPathSegment();
        return last != null ? last : "import";
    }

    /** 解析导入文件，返回 JSON 字符串：{name,type,rows,error} */
    private String parseImport(Uri uri, String name) {
        JSONObject out = new JSONObject();
        try {
            out.put("name", name == null ? "" : name);
            InputStream in = getContentResolver().openInputStream(uri);
            if (in == null) {
                out.put("error", "无法读取文件");
                return out.toString();
            }
            String lower = name == null ? "" : name.toLowerCase();
            JSONArray rows;
            if (lower.endsWith(".xlsx")) {
                rows = parseXlsx(in);
                out.put("type", "xlsx");
            } else {
                rows = parseCsv(in);
                out.put("type", "csv");
            }
            out.put("rows", rows);
        } catch (Exception e) {
            try {
                out.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    private static JSONArray parseCsv(InputStream in) throws Exception {
        byte[] bytes = readAll(in);
        String text = tryDecode(bytes);
        List<List<String>> grid = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        List<String> row = new ArrayList<>();
        boolean inQuotes = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (inQuotes) {
                if (ch == '"') {
                    if (i + 1 < text.length() && text.charAt(i + 1) == '"') {
                        cur.append('"');
                        i++;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    cur.append(ch);
                }
            } else {
                if (ch == '"') {
                    inQuotes = true;
                } else if (ch == ',') {
                    row.add(cur.toString().trim());
                    cur.setLength(0);
                } else if (ch == '\n' || ch == '\r') {
                    if (ch == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') {
                        i++;
                    }
                    row.add(cur.toString().trim());
                    cur.setLength(0);
                    grid.add(new ArrayList<>(row));
                    row.clear();
                } else {
                    cur.append(ch);
                }
            }
        }
        row.add(cur.toString().trim());
        grid.add(row);
        JSONArray out = new JSONArray();
        for (List<String> r : grid) {
            if (r.isEmpty()) continue;
            boolean empty = true;
            for (String cell : r) {
                if (cell.length() > 0) {
                    empty = false;
                    break;
                }
            }
            if (empty) continue;
            out.put(new JSONArray(r));
        }
        return out;
    }

    private static String tryDecode(byte[] bytes) {
        try {
            return new String(bytes, "UTF-8");
        } catch (Exception ignored) {
        }
        try {
            return new String(bytes, "GBK");
        } catch (Exception ignored) {
        }
        return new String(bytes, Charset.defaultCharset());
    }

    private static JSONArray parseXlsx(InputStream in) throws Exception {
        List<String> shared = new ArrayList<>();
        byte[] sheetBytes = null;
        ZipInputStream zip = new ZipInputStream(in);
        ZipEntry entry;
        while ((entry = zip.getNextEntry()) != null) {
            String n = entry.getName();
            if (n.equals("xl/sharedStrings.xml")) {
                shared = parseSharedStrings(zip);
            } else if (n.equals("xl/worksheets/sheet1.xml")
                    || (n.startsWith("xl/worksheets/") && n.endsWith(".xml"))) {
                sheetBytes = readAll(zip);
            }
            zip.closeEntry();
        }
        zip.close();
        if (sheetBytes == null) {
            return new JSONArray();
        }
        return parseSheet(sheetBytes, shared);
    }

    private static List<String> parseSharedStrings(InputStream in) throws Exception {
        List<String> out = new ArrayList<>();
        XmlPullParser p = Xml.newPullParser();
        p.setInput(new InputStreamReader(in, "UTF-8"));
        StringBuilder text = new StringBuilder();
        boolean inSi = false;
        boolean inT = false;
        int ev;
        while ((ev = p.next()) != XmlPullParser.END_DOCUMENT) {
            if (ev == XmlPullParser.START_TAG) {
                String tag = p.getName();
                if ("si".equals(tag)) {
                    inSi = true;
                    text.setLength(0);
                } else if ("t".equals(tag)) {
                    inT = true;
                }
            } else if (ev == XmlPullParser.TEXT && inT) {
                text.append(p.getText());
            } else if (ev == XmlPullParser.END_TAG) {
                String tag = p.getName();
                if ("t".equals(tag)) {
                    inT = false;
                } else if ("si".equals(tag) && inSi) {
                    inSi = false;
                    out.add(text.toString());
                }
            }
        }
        return out;
    }

    private static JSONArray parseSheet(byte[] bytes, List<String> shared) throws Exception {
        JSONArray rows = new JSONArray();
        XmlPullParser p = Xml.newPullParser();
        p.setInput(new InputStreamReader(new ByteArrayInputStream(bytes), "UTF-8"));
        JSONArray curRow = null;
        StringBuilder value = new StringBuilder();
        String cellType = null;
        boolean inV = false;
        int ev;
        while ((ev = p.next()) != XmlPullParser.END_DOCUMENT) {
            if (ev == XmlPullParser.START_TAG) {
                String tag = p.getName();
                if ("row".equals(tag)) {
                    curRow = new JSONArray();
                } else if ("c".equals(tag)) {
                    cellType = p.getAttributeValue(null, "t");
                    value.setLength(0);
                } else if ("v".equals(tag)) {
                    inV = true;
                }
            } else if (ev == XmlPullParser.TEXT && inV) {
                value.append(p.getText());
            } else if (ev == XmlPullParser.END_TAG) {
                String tag = p.getName();
                if ("v".equals(tag)) {
                    inV = false;
                } else if ("c".equals(tag)) {
                    String cell = value.toString().trim();
                    if ("s".equals(cellType)) {
                        try {
                            int idx = Integer.parseInt(cell);
                            cell = idx >= 0 && idx < shared.size() ? shared.get(idx) : "";
                        } catch (Exception ignored) {
                            cell = "";
                        }
                    }
                    if (curRow != null) {
                        curRow.put(cell);
                    }
                } else if ("row".equals(tag) && curRow != null) {
                    boolean empty = true;
                    for (int i = 0; i < curRow.length(); i++) {
                        if (!curRow.optString(i, "").isEmpty()) {
                            empty = false;
                            break;
                        }
                    }
                    if (!empty) {
                        rows.put(curRow);
                    }
                    curRow = null;
                }
            }
        }
        return rows;
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web != null && web.canGoBack()) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }
}
