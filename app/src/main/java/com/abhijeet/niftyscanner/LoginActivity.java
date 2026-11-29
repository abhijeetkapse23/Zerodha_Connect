package com.abhijeet.niftyscanner;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Shows the Zerodha login page and catches the redirect that carries
 * request_token, whatever Redirect URL is configured in the Kite app.
 */
public class LoginActivity extends Activity {
    private WebView web;
    private boolean done = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.WHITE);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return check(request.getUrl().toString());
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (check(url)) view.stopLoading();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                check(request.getUrl().toString());
            }
        });
        setContentView(web);
        web.loadUrl(getIntent().getStringExtra("url"));
    }

    private boolean check(String url) {
        if (done || url == null || !url.contains("request_token=")) return false;
        String token = Uri.parse(url).getQueryParameter("request_token");
        if (token == null || token.isEmpty()) return false;
        done = true;
        setResult(RESULT_OK, new Intent().putExtra("request_token", token));
        finish();
        return true;
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else { setResult(RESULT_CANCELED); super.onBackPressed(); }
    }
}
