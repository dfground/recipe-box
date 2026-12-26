package com.dfground.recipebox;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.provider.AlarmClock;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * assets/index.html を表示し、保存、共有の受け取り、ファイル、時計アプリとのやり取りを受け持つ。
 * データは WebView の localStorage ではなく、Store がアプリ専用フォルダに保存する。
 */
public class MainActivity extends Activity {
    private static final int EXPORT = 1;
    private static final int IMPORT = 2;
    private static final String ROUTE = "route";
    private static final String IMPORTING = "importing";

    private WebView web;
    private Store store;
    private volatile String shared;
    private volatile String picked;
    private volatile String route = "";
    /** 取り込みの途中の文字。画面が作り直されても続けられるように覚えておく */
    private volatile String importing;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        store = new Store(getFilesDir());
        if (state != null) {
            route = state.getString(ROUTE, "");
            shared = state.getString(IMPORTING);
        } else {
            takeShare(getIntent());
        }

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.paper));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // アプリの画面以外は開かない
                return !"appassets.androidplatform.net".equals(request.getUrl().getHost());
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");
        setContentView(web);
        web.loadUrl("https://appassets.androidplatform.net/assets/index.html");
    }

    /** 起動中に共有を受け取った */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (takeShare(intent)) tell("shared", "");
    }

    private boolean takeShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return false;
        // 履歴から開き直したときに、前の共有をもう一度取り込まない
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        shared = text == null ? "" : text.toString();
        return true;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString(ROUTE, route);
        // 大きすぎる文字はOSが受け付けず、アプリが落ちるので覚えない
        String text = shared != null ? shared : importing;
        if (text != null && text.length() < 100000) out.putString(IMPORTING, text);
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        tell("night", "");
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    /** 戻るボタン: 画面側で戻れなければアプリを閉じる */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("!!(window.appBack && window.appBack())", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri == null) return;
        new Thread(() -> {
            if (request == EXPORT) {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    store.copyTo(out);
                    tell("exported", "ok");
                } catch (Exception e) {
                    tell("exported", "");
                }
            } else if (request == IMPORT) {
                try {
                    picked = Store.readAll(getContentResolver().openInputStream(uri));
                    tell("picked", "ok");
                } catch (Exception e) {
                    tell("picked", "");
                }
            }
        }).start();
    }

    /** 画面に知らせる。引数は決まった短い語だけにする */
    private void tell(String what, String arg) {
        runOnUiThread(() -> web.evaluateJavascript("window.onNative && window.onNative('" + what + "','" + arg + "')", null));
    }

    private boolean open(Intent intent, int request) {
        try {
            if (request > 0) startActivityForResult(intent, request);
            else startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }

    /** 画面から呼ぶ機能 */
    private class Bridge {
        /** 先頭の1文字が結果。"0" まだ保存なし、"1" 続きが内容、"E" 読めない */
        @JavascriptInterface
        public String load() {
            try {
                String text = store.read();
                return text == null ? "0" : "1" + text;
            } catch (Exception | OutOfMemoryError e) {
                return "E";
            }
        }

        @JavascriptInterface
        public boolean save(String text) {
            try {
                store.write(text);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean setAside() {
            try {
                store.setAside(new SimpleDateFormat("yyyy-MM-dd-HH-mm-ss", Locale.US).format(new Date()));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String savedNames() {
            return String.join(",", store.savedNames());
        }

        @JavascriptInterface
        public String readSaved(String name) {
            try {
                return store.readSaved(name);
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String takeShared() {
            String text = shared;
            shared = null;
            return text;
        }

        /** 取り込みを始めたら文字を、終えたら null を渡す */
        @JavascriptInterface
        public void setImporting(String text) {
            importing = text;
        }

        @JavascriptInterface
        public String takePicked() {
            String text = picked;
            picked = null;
            return text;
        }

        @JavascriptInterface
        public String readClipboard() {
            ClipData clip = getSystemService(ClipboardManager.class).getPrimaryClip();
            CharSequence text = clip == null || clip.getItemCount() == 0 ? null : clip.getItemAt(0).coerceToText(MainActivity.this);
            return text == null ? "" : text.toString();
        }

        @JavascriptInterface
        public void copyText(String text) {
            ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("レシピ帖", text));
        }

        @JavascriptInterface
        public boolean exportFile(String name) {
            return open(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json").putExtra(Intent.EXTRA_TITLE, name), EXPORT);
        }

        @JavascriptInterface
        public boolean pickFile() {
            return open(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), IMPORT);
        }

        /** 端末の時計アプリでタイマーを始める。画面はレシピのまま */
        @JavascriptInterface
        public boolean startTimer(int seconds, String label) {
            return open(new Intent(AlarmClock.ACTION_SET_TIMER).putExtra(AlarmClock.EXTRA_LENGTH, seconds)
                    .putExtra(AlarmClock.EXTRA_MESSAGE, label).putExtra(AlarmClock.EXTRA_SKIP_UI, true), 0);
        }

        @JavascriptInterface
        public boolean openUrl(String url) {
            return url.startsWith("https://") && open(new Intent(Intent.ACTION_VIEW, Uri.parse(url)), 0);
        }

        @JavascriptInterface
        public void keepScreenOn(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        /** 時計アプリなどに移っている間に終了されても、同じ画面に戻すため */
        @JavascriptInterface
        public void setRoute(String value) {
            route = value;
        }

        @JavascriptInterface
        public String getRoute() {
            return route;
        }

        @JavascriptInterface
        public boolean isNight() {
            return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        }

        @JavascriptInterface
        public String getVersion() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "";
            }
        }
    }
}
