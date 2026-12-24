package vn.champhieu.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

/** Google authorization, isolated from the WebView and bound to one active request. */
final class DriveOAuth {
  private static final String ORIGIN = "https://appassets.androidplatform.net";
  private static final String PAGE = "/assets/index.html";
  private static final String SCOPE = "https://www.googleapis.com/auth/drive.file";
  private static final String PATH = "/oauth2redirect";
  private static final long TIMEOUT_MS = 180_000;
  private static final SecureRandom RANDOM = new SecureRandom();
  private final Activity activity;
  private final WebView web;
  private final String clientId;
  private final String scheme;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private Pending pending;
  private boolean leftApp;

  private static final class Pending {
    final String id;
    final String state = randomValue();
    final String verifier = randomValue();
    boolean exchanging;

    Pending(String id) { this.id = id; }
  }

  DriveOAuth(Activity activity, WebView web, String clientId) {
    this.activity = activity;
    this.web = web;
    this.clientId = clientId;
    this.scheme = clientId.isEmpty() ? "" : "com.googleusercontent.apps." + clientId.split("\\.")[0];
  }

  private static String encode(byte[] bytes) {
    return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
  }

  private static String randomValue() {
    byte[] bytes = new byte[32];
    RANDOM.nextBytes(bytes);
    return encode(bytes);
  }

  private String redirectUri() { return scheme + ":" + PATH; }

  private boolean trustedPage() {
    String current = web.getUrl();
    if (current == null) return false;
    Uri uri = Uri.parse(current);
    return "https".equals(uri.getScheme())
        && "appassets.androidplatform.net".equals(uri.getEncodedAuthority())
        && PAGE.equals(uri.getEncodedPath());
  }

  void start(String id) {
    if (!trustedPage() || id == null || !id.matches("[a-f0-9]{32}")) return;
    if (pending != null) {
      deliver(id, "Đang có một yêu cầu đăng nhập Google.", null, 0);
      return;
    }
    if (clientId.isEmpty()) {
      deliver(id, "APK này chưa được cấu hình Google Drive. Có thể chấm ngoại tuyến hoặc dùng bản web.", null, 0);
      return;
    }
    final Pending p = new Pending(id);
    pending = p;
    handler.postDelayed(() -> finish(p, "Đăng nhập Google đã hết thời gian chờ.", null, 0), TIMEOUT_MS);
    try {
      String challenge = encode(MessageDigest.getInstance("SHA-256")
          .digest(p.verifier.getBytes(StandardCharsets.US_ASCII)));
      Uri auth = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth").buildUpon()
          .appendQueryParameter("client_id", clientId).appendQueryParameter("redirect_uri", redirectUri())
          .appendQueryParameter("response_type", "code").appendQueryParameter("scope", SCOPE)
          .appendQueryParameter("state", p.state).appendQueryParameter("code_challenge", challenge)
          .appendQueryParameter("code_challenge_method", "S256").appendQueryParameter("prompt", "select_account")
          .build();
      // AndroidX CustomTabsIntent uses the same VIEW intent and SESSION extra.
      // Pin Chrome instead of silently opening credentials in the app WebView.
      Bundle options = new Bundle();
      options.putBinder("android.support.customtabs.extra.SESSION", null);
      activity.startActivity(new Intent(Intent.ACTION_VIEW, auth)
          .setPackage("com.android.chrome").putExtras(options));
    } catch (NoSuchAlgorithmException | RuntimeException e) {
      finish(p, "Không mở được Chrome để đăng nhập Google. Hãy cài hoặc bật Chrome.", null, 0);
    }
  }

  void onPause() { if (pending != null) leftApp = true; }

  void onResume() {
    if (!leftApp) return;
    leftApp = false;
    Pending p = pending;
    handler.postDelayed(() -> {
      if (p != null && !p.exchanging && !leftApp) finish(p, "Đã đóng cửa sổ đăng nhập Google.", null, 0);
    }, 1000);
  }

  void onRedirect(Intent intent) {
    Pending p = pending;
    if (p == null || p.exchanging || intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
    Uri u = intent.getData();
    if (u == null || u.isOpaque() || !scheme.equals(u.getScheme()) || u.getEncodedAuthority() != null
        || !PATH.equals(u.getEncodedPath()) || u.getEncodedFragment() != null) return;
    if (u.getQueryParameters("state").size() != 1 || !p.state.equals(u.getQueryParameter("state"))) return;
    if (u.getQueryParameter("error") != null) {
      finish(p, "Google không cấp quyền Drive hoặc thao tác đã bị hủy.", null, 0);
      return;
    }
    String code = u.getQueryParameter("code");
    if (u.getQueryParameters("code").size() != 1 || code == null || code.isEmpty() || code.length() > 4096) {
      finish(p, "Google không trả về mã đăng nhập hợp lệ.", null, 0);
      return;
    }
    p.exchanging = true;
    new Thread(() -> exchange(p, code), "KimGrade-DriveOAuth").start();
  }

  private void exchange(Pending p, String code) {
    HttpsURLConnection conn = null;
    try {
      conn = (HttpsURLConnection) new URL("https://oauth2.googleapis.com/token").openConnection();
      conn.setConnectTimeout(15_000);
      conn.setReadTimeout(15_000);
      conn.setInstanceFollowRedirects(false);
      conn.setRequestMethod("POST");
      conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
      conn.setDoOutput(true);
      String body = new Uri.Builder().appendQueryParameter("code", code)
          .appendQueryParameter("client_id", clientId).appendQueryParameter("redirect_uri", redirectUri())
          .appendQueryParameter("code_verifier", p.verifier)
          .appendQueryParameter("grant_type", "authorization_code").build().getEncodedQuery();
      byte[] bytes = body.getBytes(StandardCharsets.US_ASCII);
      conn.setFixedLengthStreamingMode(bytes.length);
      try (OutputStream out = conn.getOutputStream()) { out.write(bytes); }
      if (conn.getResponseCode() != 200) throw new IOException("OAuth token request failed");
      ByteArrayOutputStream buffer = new ByteArrayOutputStream();
      try (InputStream in = conn.getInputStream()) {
        byte[] chunk = new byte[4096];
        int count;
        while ((count = in.read(chunk)) != -1) {
          if (buffer.size() + count > 65536) throw new IOException("Unexpected token response size");
          buffer.write(chunk, 0, count);
        }
      }
      JSONObject result = new JSONObject(buffer.toString("UTF-8"));
      String token = result.getString("access_token");
      int seconds = result.getInt("expires_in");
      if (token.isEmpty() || seconds <= 60 || !"Bearer".equalsIgnoreCase(result.getString("token_type"))) {
        throw new IOException("Invalid OAuth token response");
      }
      handler.post(() -> finish(p, null, token, seconds));
    } catch (IOException | JSONException e) {
      handler.post(() -> finish(p, "Không lấy được token Google Drive. Kiểm tra mạng và cấu hình OAuth Android.", null, 0));
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  void clear() {
    pending = null;
    leftApp = false;
    handler.removeCallbacksAndMessages(null);
  }

  private void finish(Pending p, String error, String token, int seconds) {
    if (p != pending) return;
    clear();
    deliver(p.id, error, token, seconds);
  }

  private void deliver(String id, String error, String token, int seconds) {
    if (!trustedPage() || activity.isFinishing() || activity.isDestroyed()) return;
    try {
      JSONObject reply = new JSONObject().put("type", "kim-grade-drive-oauth").put("id", id);
      if (error != null) reply.put("error", error);
      else reply.put("access_token", token).put("expires_in", seconds);
      web.postWebMessage(new WebMessage(reply.toString()), Uri.parse(ORIGIN));
    } catch (JSONException impossible) {
      throw new IllegalStateException(impossible);
    }
  }
}
