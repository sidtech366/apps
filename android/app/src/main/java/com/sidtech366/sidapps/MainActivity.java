package com.sidtech366.sidapps;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import java.util.HashSet;
import java.util.Set;

public class MainActivity extends Activity {

    static final String STORE_URL = "https://sidtech366.github.io/apps/";
    static final String STORE_HOST = "sidtech366.github.io";
    static final String APK_MIME = "application/vnd.android.package-archive";

    private WebView web;
    private SwipeRefreshLayout swipe;
    private ProgressBar progress;
    private DownloadManager dm;
    private SharedPreferences prefs;
    private long pendingInstall = -1;
    private boolean firstLoadDone = false;
    private volatile boolean sharing = false;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private final BroadcastReceiver downloadDone = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            long id = i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
            if (id != -1 && isOurDownload(id)) onDownloadFinished(id);
        }
    };

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        prefs = getSharedPreferences("sidapps", MODE_PRIVATE);

        FrameLayout root = new FrameLayout(this);
        swipe = new SwipeRefreshLayout(this);
        web = new WebView(this);
        swipe.addView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(swipe, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setIndeterminate(false);
        int primary = isNight() ? Color.parseColor("#4FD8A0") : Color.parseColor("#01875F");
        if (Build.VERSION.SDK_INT >= 21) {
            progress.setProgressTintList(android.content.res.ColorStateList.valueOf(primary));
        }
        FrameLayout.LayoutParams plp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP);
        root.addView(progress, plp);
        setContentView(root);

        swipe.setColorSchemeColors(primary);
        swipe.setOnRefreshListener(() -> web.reload());

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " SidAppsAndroid/" + appVersion());
        CookieManager.getInstance().setAcceptCookie(true);

        web.addJavascriptInterface(new Bridge(), "SidAndroid");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int p) {
                progress.setProgress(p);
                progress.setVisibility(p >= 100 ? View.GONE : View.VISIBLE);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return handleUrl(req.getUrl().toString());
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                swipe.setRefreshing(false);
                if (!firstLoadDone) {
                    firstLoadDone = true;
                    getWindow().setBackgroundDrawable(new ColorDrawable(isNight() ? Color.parseColor("#131314") : Color.WHITE));
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showOffline();
            }
        });
        web.setDownloadListener((url, ua, contentDisposition, mime, length) ->
                startDownload(url, URLUtil.guessFileName(url, contentDisposition, mime)));

        Uri data = getIntent() != null ? getIntent().getData() : null;
        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(data != null && STORE_HOST.equals(data.getHost()) ? data.toString() : STORE_URL);

        IntentFilter f = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(downloadDone, f, Context.RECEIVER_EXPORTED);
        else registerReceiver(downloadDone, f);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri data = intent.getData();
        if (data != null && STORE_HOST.equals(data.getHost())) web.loadUrl(data.toString());
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pendingInstall != -1 && canInstall()) {
            long id = pendingInstall;
            pendingInstall = -1;
            installDownloaded(id);
        }
        // finished downloads that were not installed while the app was in background
        for (String sid : new HashSet<>(prefs.getStringSet("waiting", new HashSet<>()))) {
            long id = Long.parseLong(sid);
            if (downloadStatus(id) == DownloadManager.STATUS_SUCCESSFUL) onDownloadFinished(id);
        }
        if (web != null) web.evaluateJavascript("window.sidRefresh&&window.sidRefresh()", null);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        try { unregisterReceiver(downloadDone); } catch (Exception ignored) { }
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /* ---------------- navigation ---------------- */

    private boolean handleUrl(String url) {
        Uri u = Uri.parse(url);
        String scheme = u.getScheme() == null ? "" : u.getScheme();
        if ((scheme.equals("http") || scheme.equals("https")) && STORE_HOST.equals(u.getHost())
                && u.getPath() != null && u.getPath().startsWith("/apps")) {
            return false; // stay inside the store
        }
        if (looksLikeApk(url)) {
            startDownload(url, null);
            return true;
        }
        openExternal(url);
        return true;
    }

    private boolean looksLikeApk(String url) {
        String l = url.toLowerCase();
        return l.contains(".apk") || l.contains("/releases/download/")
                || l.contains("drive.google.com/uc") || l.contains("export=download");
    }

    private void openExternal(String url) {
        try {
            Intent i;
            if (url.startsWith("intent:")) i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
            else i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            toast("यह लिंक नहीं खुल सका");
        }
    }

    private void showOffline() {
        swipe.setRefreshing(false);
        boolean night = isNight();
        String bg = night ? "#131314" : "#ffffff", fg = night ? "#e3e3e3" : "#202124", pr = night ? "#4FD8A0" : "#01875F";
        String html = "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head>"
                + "<body style='margin:0;font-family:sans-serif;background:" + bg + ";color:" + fg + ";display:flex;align-items:center;justify-content:center;height:100vh;text-align:center'>"
                + "<div style='padding:24px'><div style='font-size:56px'>📶</div><h2 style='font-weight:500'>इंटरनेट नहीं है</h2>"
                + "<p style='opacity:.7'>कनेक्शन चेक करके फिर से कोशिश करें</p>"
                + "<a href='" + STORE_URL + "' style='display:inline-block;margin-top:12px;background:" + pr + ";color:" + bg + ";padding:12px 28px;border-radius:24px;text-decoration:none;font-weight:600'>फिर से कोशिश करें</a></div></body></html>";
        web.loadDataWithBaseURL(STORE_URL, html, "text/html", "utf-8", null);
    }

    /* ---------------- downloads & install ---------------- */

    private void startDownload(String url, String name) {
        try {
            String file = safeName(name == null || name.isEmpty() ? URLUtil.guessFileName(url, null, APK_MIME) : name);
            if (!file.toLowerCase().endsWith(".apk")) file = file.replaceAll("\\.bin$", "") + ".apk";
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            r.setMimeType(APK_MIME);
            r.setTitle(file.replaceAll("(?i)\\.apk$", ""));
            r.setDescription("Sid Apps से डाउनलोड हो रहा है");
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, System.currentTimeMillis() + "-" + file);
            r.addRequestHeader("User-Agent", web.getSettings().getUserAgentString());
            long id = dm.enqueue(r);
            Set<String> w = new HashSet<>(prefs.getStringSet("waiting", new HashSet<>()));
            w.add(String.valueOf(id));
            prefs.edit().putStringSet("waiting", w).apply();
            toast("डाउनलोड शुरू हो गया… पूरा होते ही इंस्टॉल खुलेगा");
            web.evaluateJavascript("window.sidDownloadStarted&&window.sidDownloadStarted()", null);
        } catch (Exception e) {
            toast("डाउनलोड नहीं हो सका: " + e.getMessage());
        }
    }

    private boolean isOurDownload(long id) {
        return prefs.getStringSet("waiting", new HashSet<>()).contains(String.valueOf(id));
    }

    private void forget(long id) {
        Set<String> w = new HashSet<>(prefs.getStringSet("waiting", new HashSet<>()));
        w.remove(String.valueOf(id));
        prefs.edit().putStringSet("waiting", w).apply();
    }

    private int downloadStatus(long id) {
        try (Cursor c = dm.query(new DownloadManager.Query().setFilterById(id))) {
            if (c != null && c.moveToFirst()) return c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
        } catch (Exception ignored) { }
        return -1;
    }

    private void onDownloadFinished(long id) {
        int st = downloadStatus(id);
        if (st == DownloadManager.STATUS_SUCCESSFUL) {
            forget(id);
            installDownloaded(id);
        } else if (st == DownloadManager.STATUS_FAILED || st == -1) {
            forget(id);
            toast("डाउनलोड फेल हो गया, फिर से कोशिश करें");
        }
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls();
    }

    private void installDownloaded(long id) {
        Uri uri = dm.getUriForDownloadedFile(id);
        if (uri == null) { toast("फ़ाइल नहीं मिली"); return; }
        if (!canInstall()) {
            pendingInstall = id;
            toast("Sid Apps को ऐप इंस्टॉल करने की अनुमति दें");
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            } catch (ActivityNotFoundException e) {
                startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS));
            }
            return;
        }
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, APK_MIME);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast("इंस्टॉलर नहीं खुला");
        }
    }

    /* ---------------- share APK file ---------------- */

    private void shareApk(String pkg, String url, String name) {
        if (sharing) { toast("पिछला शेयर तैयार हो रहा है…"); return; }
        sharing = true;
        final String label = (name == null || name.trim().isEmpty()) ? "App" : name.trim();
        final String ua = web.getSettings().getUserAgentString();
        toast(label + " शेयर के लिए तैयार हो रहा है…");
        io.execute(() -> {
            try {
                File dir = new File(getCacheDir(), "share");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("cache");
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
                    f.delete();
                String base = safeName(label).replaceAll("\\s+", "").replaceAll("(?i)\\.apk$", "");
                if (base.isEmpty()) base = "App";
                File out = null;
                if (pkg != null && !pkg.isEmpty()) {
                    try {
                        ApplicationInfo ai = getPackageManager().getApplicationInfo(pkg, 0);
                        boolean split = Build.VERSION.SDK_INT >= 21 && ai.splitSourceDirs != null && ai.splitSourceDirs.length > 0;
                        if (!split && ai.sourceDir != null) {
                            String v = installedVersion(pkg);
                            out = new File(dir, base + (v.isEmpty() || v.equals("installed") ? "" : "-" + v.replaceAll("[^\\w.]", "")) + ".apk");
                            File src = new File(ai.sourceDir);
                            try (InputStream in = new FileInputStream(src)) { copy(in, out, src.length()); }
                        }
                    } catch (PackageManager.NameNotFoundException ignored) { }
                }
                if (out == null) {
                    if (url == null || url.isEmpty()) throw new IOException("डाउनलोड लिंक नहीं है");
                    out = new File(dir, base + ".apk");
                    HttpURLConnection c = open(url, ua);
                    try (InputStream in = c.getInputStream()) { copy(in, out, c.getContentLength()); }
                    finally { c.disconnect(); }
                }
                final File file = out;
                runOnUiThread(() -> sendApk(file, label));
            } catch (Exception e) {
                toast("शेयर नहीं हो सका: " + e.getMessage());
            } finally {
                sharing = false;
                runOnUiThread(() -> progress.setVisibility(View.GONE));
            }
        });
    }

    /* follows redirects across hosts (github → objects.githubusercontent.com) */
    private HttpURLConnection open(String url, String ua) throws IOException {
        String u = url;
        for (int i = 0; i < 8; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", ua);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new IOException("redirect");
                u = new URL(new URL(u), loc).toString();
                continue;
            }
            if (code >= 400) { c.disconnect(); throw new IOException("HTTP " + code); }
            return c;
        }
        throw new IOException("too many redirects");
    }

    private void copy(InputStream in, File out, long total) throws IOException {
        byte[] buf = new byte[64 * 1024];
        long done = 0;
        int lastPct = -1;
        try (OutputStream os = new FileOutputStream(out)) {
            int n;
            while ((n = in.read(buf)) > 0) {
                os.write(buf, 0, n);
                done += n;
                if (total > 0) {
                    int pct = (int) (done * 100 / total);
                    if (pct != lastPct) {
                        lastPct = pct;
                        runOnUiThread(() -> { progress.setVisibility(View.VISIBLE); progress.setProgress(pct); });
                    }
                }
            }
        }
    }

    private void sendApk(File file, String label) {
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".files", file);
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType(APK_MIME);
            i.putExtra(Intent.EXTRA_STREAM, uri);
            i.putExtra(Intent.EXTRA_SUBJECT, label);
            i.putExtra(Intent.EXTRA_TEXT, label + " ऐप (Sid Apps से)\nऔर ऐप्स: " + STORE_URL);
            i.setClipData(ClipData.newRawUri(label, uri));
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(i, label + " शेयर करें");
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(chooser);
        } catch (Exception e) {
            toast("शेयर नहीं हो सका: " + e.getMessage());
        }
    }

    /* ---------------- helpers ---------------- */

    private String installedVersion(String pkg) {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(pkg, 0);
            return pi.versionName == null ? "installed" : pi.versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "";
        }
    }

    private String appVersion() {
        String v = installedVersion(getPackageName());
        return v.isEmpty() ? "1" : v;
    }

    private static String safeName(String s) {
        s = s.replaceAll("[^\\p{L}\\p{N}._ -]", "").trim();
        return s.isEmpty() ? "app.apk" : s;
    }

    private boolean isNight() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void toast(String m) {
        runOnUiThread(() -> Toast.makeText(this, m, Toast.LENGTH_LONG).show());
    }

    /* ---------------- JS bridge: window.SidAndroid ---------------- */

    class Bridge {
        @JavascriptInterface
        public boolean isApp() { return true; }

        @JavascriptInterface
        public String appVersion() { return MainActivity.this.appVersion(); }

        @JavascriptInterface
        public String installedVersion(String pkg) {
            if (pkg == null || pkg.isEmpty()) return "";
            return MainActivity.this.installedVersion(pkg);
        }

        @JavascriptInterface
        public void download(String url, String name) {
            runOnUiThread(() -> startDownload(url, name == null ? null : name + ".apk"));
        }

        @JavascriptInterface
        public boolean open(String pkg) {
            Intent i = getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            runOnUiThread(() -> startActivity(i));
            return true;
        }

        @JavascriptInterface
        public void uninstall(String pkg) {
            Intent i = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            runOnUiThread(() -> startActivity(i));
        }

        @JavascriptInterface
        public void share(String title, String url) {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_SUBJECT, title);
            i.putExtra(Intent.EXTRA_TEXT, title + "\n" + url);
            runOnUiThread(() -> startActivity(Intent.createChooser(i, "Share")));
        }

        @JavascriptInterface
        public void shareApk(String pkg, String url, String name) {
            runOnUiThread(() -> MainActivity.this.shareApk(pkg, url, name));
        }

        @JavascriptInterface
        public void openUrl(String url) {
            runOnUiThread(() -> openExternal(url));
        }
    }
}
