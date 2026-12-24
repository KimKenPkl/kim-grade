package vn.champhieu.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;

/**
 * Vỏ Android cho ứng dụng web KIM Grade.
 *
 * Nguyên tắc:
 *  - Toàn bộ HTML/CSS/JS nằm trong APK (assets/www) và được phục vụ qua một
 *    origin HTTPS cục bộ (https://appassets.androidplatform.net/assets/).
 *    Chấm bài chạy hoàn toàn ngoại tuyến; WebView chặn http và mọi URL không
 *    phải HTTPS. HTTPS ra ngoài chỉ dùng khi người dùng chủ động bấm
 *    "Đánh giá bằng Muse AI" / "Kiểm tra kết nối" tới API đã cấu hình.
 *  - Quyền CAMERA được cấp đúng lúc: chỉ khi trang đang ở màn quét (#/scan),
 *    chỉ cho yêu cầu video (không micro), và chỉ sau khi người dùng đồng ý.
 *  - Tải tệp (CSV/ZIP do app tạo) đi qua SAF (ACTION_CREATE_DOCUMENT);
 *    tệp do app sinh ra được chuyển sang native theo từng khối Base64.
 *  - Chọn tệp (ảnh, CSV, XLSX, ZIP) đi qua SAF (ACTION_OPEN_DOCUMENT).
 */
public final class MainActivity extends Activity {

  private static final String HOST = "appassets.androidplatform.net";
  private static final String BASE = "https://" + HOST + "/assets/";
  private static final String ASSET_ROOT = "www/";
  private static final String BRIDGE_JS = "native-bridge.js";

  private static final int REQ_FILE = 10;
  private static final int REQ_SAVE = 11;
  private static final int REQ_CAMERA = 20;

  private static final long MAX_EXPORT = 96L * 1024 * 1024; // 96 MB dữ liệu xuất

  private WebView web;
  private ValueCallback<Uri[]> chooser;
  private PermissionRequest cameraRequest;
  private boolean resumed = false;
  private DriveOAuth driveOAuth;

  /** Dữ liệu chờ lưu qua SAF. */
  private byte[] exportBytes;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);

    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(0xFFFDF8F5);
    web = new WebView(this);
    int clientId = getResources().getIdentifier("drive_android_client_id", "string", getPackageName());
    driveOAuth = new DriveOAuth(this, web, clientId == 0 ? "" : getString(clientId));
    web.setBackgroundColor(0xFFFDF8F5);
    root.addView(web, new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    setContentView(root);

    applySystemBarInsets(root, web);
    styleSystemBars();

    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setUseWideViewPort(true);
    s.setLoadWithOverviewMode(true);
    s.setSupportZoom(false);
    s.setBuiltInZoomControls(false);
    s.setDisplayZoomControls(false);
    s.setAllowFileAccess(false);
    // Cho phép truy cập content:// vì trình chọn tệp SAF trả về content:// URI;
    // mọi URL khác vẫn bị shouldInterceptRequest chặn.
    s.setAllowContentAccess(true);
    s.setAllowFileAccessFromFileURLs(false);
    s.setAllowUniversalAccessFromFileURLs(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    s.setJavaScriptCanOpenWindowsAutomatically(false);
    s.setSupportMultipleWindows(false);
    s.setGeolocationEnabled(false);
    s.setDefaultTextEncodingName("utf-8");

    CookieManager.getInstance().setAcceptCookie(false);
    CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);

    web.addJavascriptInterface(new NativeBridge(), "CPNative");

    web.setWebViewClient(new WebViewClient() {
      @Override
      public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
        denyPendingCamera();
        driveOAuth.clear();
      }

      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        return serveAsset(request.getUrl());
      }

      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri u = request.getUrl();
        boolean internal = "https".equals(u.getScheme()) && HOST.equals(u.getHost())
            && u.getPort() == -1 && u.getPath() != null && u.getPath().startsWith("/assets/");
        if (internal) return false;
        if (request.isForMainFrame() && request.hasGesture() && "https".equals(u.getScheme())) {
          new AlertDialog.Builder(MainActivity.this)
              .setMessage("Mở liên kết này bằng trình duyệt ngoài?")
              .setPositiveButton("Mở", (d, w) -> {
                try {
                  startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (ActivityNotFoundException e) {
                  toast("Không có trình duyệt phù hợp.");
                }
              })
              .setNegativeButton("Hủy", null)
              .show();
        }
        return true;
      }

      @Override
      public void onPageFinished(WebView view, String url) {
        if (url != null && url.startsWith(BASE)) injectBridge(view);
      }
    });

    web.setWebChromeClient(new WebChromeClient() {
      @Override
      public void onPermissionRequest(PermissionRequest request) {
        runOnUiThread(() -> {
          Uri origin = request.getOrigin();
          String[] resources = request.getResources();
          boolean trusted = origin != null && "https".equals(origin.getScheme())
              && HOST.equals(origin.getHost()) && origin.getPort() == -1;
          boolean videoOnly = resources != null && resources.length == 1
              && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resources[0]);
          if (!trusted || !videoOnly || !isCameraPage() || !resumed || isFinishing()) {
            request.deny();
            return;
          }
          denyPendingCamera();
          if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
          } else {
            cameraRequest = request;
            requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAMERA);
          }
        });
      }

      @Override
      public void onPermissionRequestCanceled(PermissionRequest request) {
        runOnUiThread(() -> {
          if (cameraRequest == request) cameraRequest = null;
        });
      }

      @Override
      public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
          FileChooserParams params) {
        if (chooser != null) chooser.onReceiveValue(null);
        chooser = callback;

        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType("*/*");
        pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
            params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);

        LinkedHashSet<String> mimes = new LinkedHashSet<>();
        String[] accept = params.getAcceptTypes();
        if (accept != null) {
          for (String a : accept) {
            String m = normalizeAccept(a);
            if (m != null) mimes.add(m);
          }
        }
        if (mimes.size() == 1) {
          pick.setType(mimes.iterator().next());
        } else if (mimes.size() > 1) {
          pick.setType("*/*");
          pick.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
        }
        try {
          startActivityForResult(pick, REQ_FILE);
        } catch (ActivityNotFoundException e) {
          chooser.onReceiveValue(null);
          chooser = null;
          toast("Không có trình chọn tệp trên máy này.");
        }
        return true;
      }

      @Override
      public boolean onJsAlert(WebView v, String url, String message, android.webkit.JsResult result) {
        new AlertDialog.Builder(MainActivity.this)
            .setMessage(message)
            .setPositiveButton("Đóng", (d, w) -> result.confirm())
            .setOnCancelListener(d -> result.cancel())
            .show();
        return true;
      }

      @Override
      public boolean onJsConfirm(WebView v, String url, String message, android.webkit.JsResult result) {
        new AlertDialog.Builder(MainActivity.this)
            .setMessage(message)
            .setPositiveButton("Đồng ý", (d, w) -> result.confirm())
            .setNegativeButton("Hủy", (d, w) -> result.cancel())
            .setOnCancelListener(d -> result.cancel())
            .show();
        return true;
      }
    });

    web.loadUrl(BASE + "index.html");
  }

  // ------------------------------------------------------------------ assets

  private WebResourceResponse serveAsset(Uri u) {
    if (u == null) return null;
    String scheme = u.getScheme();
    // blob:/data:/content:/about: do WebView tự xử lý trong tiến trình (ảnh xem
    // trước, tệp do app tạo, tệp người dùng chọn). Chỉ chặn http(s) lạ.
    if (!"https".equals(scheme)) {
      return "http".equals(scheme) ? blocked() : null;
    }
    if (!HOST.equals(u.getHost())) {
      // HTTPS ra ngoài (API Muse AI người dùng tự cấu hình) để WebView tự gọi.
      // http đã bị chặn ở trên; usesCleartextTraffic=false chặn thêm ở tầng hệ thống.
      return null;
    }
    if (u.getPort() != -1) {
      return blocked();
    }
    String path = u.getPath();
    if (path == null || !path.startsWith("/assets/")) return blocked();
    String rel = path.substring("/assets/".length());
    if (rel.isEmpty() || rel.endsWith("/")) rel = rel + "index.html";
    if (rel.contains("..") || rel.contains("\\") || rel.indexOf('\0') >= 0 || rel.startsWith("/")) {
      return blocked();
    }
    try {
      InputStream in = getAssets().open(ASSET_ROOT + rel);
      Map<String, String> headers = new HashMap<>();
      headers.put("X-Content-Type-Options", "nosniff");
      headers.put("Cache-Control", "no-store");
      headers.put("Content-Security-Policy",
          "default-src 'self' data: blob:; "
              + "script-src 'self' 'unsafe-inline'; "
              + "style-src 'self' 'unsafe-inline'; "
              + "img-src 'self' data: blob:; "
              + "media-src 'self' blob: data:; "
              + "font-src 'self' data:; "
              + "connect-src 'self' data: blob: https:; "
              + "worker-src 'self' blob:; "
              + "frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'");
      return new WebResourceResponse(mimeFor(rel), charsetFor(rel), 200, "OK", headers, in);
    } catch (IOException e) {
      return notFound();
    }
  }

  private static String mimeFor(String rel) {
    String ext = MimeTypeMap.getFileExtensionFromUrl(rel.replace(" ", "%20"));
    String mime = ext == null ? null
        : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase(Locale.ROOT));
    if (mime != null) return mime;
    String lower = rel.toLowerCase(Locale.ROOT);
    if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
    if (lower.endsWith(".json")) return "application/json";
    if (lower.endsWith(".webmanifest")) return "application/manifest+json";
    if (lower.endsWith(".svg")) return "image/svg+xml";
    return "application/octet-stream";
  }

  private static String charsetFor(String rel) {
    String lower = rel.toLowerCase(Locale.ROOT);
    if (lower.endsWith(".html") || lower.endsWith(".js") || lower.endsWith(".mjs")
        || lower.endsWith(".css") || lower.endsWith(".json") || lower.endsWith(".webmanifest")
        || lower.endsWith(".svg")) {
      return "utf-8";
    }
    return null;
  }

  private static WebResourceResponse blocked() {
    return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked",
        Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
  }

  private static WebResourceResponse notFound() {
    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
        Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
  }

  private void injectBridge(WebView view) {
    try {
      InputStream in = getAssets().open(BRIDGE_JS);
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[8192];
      int n;
      while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
      in.close();
      view.evaluateJavascript(out.toString("UTF-8"), null);
    } catch (IOException e) {
      toast("Không nạp được cầu nối tệp.");
    }
  }

  // ------------------------------------------------------------------ camera

  /**
   * Camera chỉ dùng trên tài liệu nội bộ: chấm phiếu hoặc nhập QR đáp án.
   */
  private boolean isCameraPage() {
    if (web == null) return false;
    String url = web.getUrl();
    if (url == null) return false;
    Uri u = Uri.parse(url);
    if (!"https".equals(u.getScheme()) || !HOST.equals(u.getHost()) || u.getPort() != -1
        || !"/assets/index.html".equals(u.getPath())) return false;
    String frag = u.getFragment();
    if (frag == null) return true; // Trang đầu cũng mở được trình tạo bài.
    String route = frag.startsWith("/") ? frag.substring(1) : frag;
    int q = route.indexOf('?');
    if (q >= 0) route = route.substring(0, q);
    return route.isEmpty() || route.equals("scan") || route.equals("exams") || route.equals("dashboard");
  }

  private void denyPendingCamera() {
    if (cameraRequest != null) {
      cameraRequest.deny();
      cameraRequest = null;
    }
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(requestCode, permissions, results);
    if (requestCode == REQ_CAMERA && cameraRequest != null) {
      PermissionRequest pending = cameraRequest;
      cameraRequest = null;
      if (results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED
          && !isFinishing() && isCameraPage()) {
        pending.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
      } else {
        pending.deny();
        if (results.length == 1 && results[0] != PackageManager.PERMISSION_GRANTED) {
          toast("Chưa được cấp quyền camera. Có thể chọn ảnh từ thư viện thay thế.");
        }
      }
    }
  }

  @Override
  protected void onResume() {
    super.onResume();
    resumed = true;
    driveOAuth.onResume();
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    driveOAuth.onRedirect(intent);
  }

  @Override
  protected void onPause() {
    resumed = false;
    driveOAuth.onPause();
    // Đóng camera trong trang khi app ra sau — trừ lúc đang chờ hộp thoại quyền.
    if (web != null && cameraRequest == null) {
      web.evaluateJavascript("window.dispatchEvent(new Event('pagehide'))", null);
    }
    super.onPause();
  }

  @Override
  protected void onStop() {
    denyPendingCamera();
    if (web != null) {
      web.evaluateJavascript("window.dispatchEvent(new Event('pagehide'))", null);
    }
    super.onStop();
  }

  @Override
  public void onBackPressed() {
    if (web != null && web.canGoBack()) {
      web.goBack();
    } else {
      super.onBackPressed();
    }
  }

  // ------------------------------------------------------------------ system UI

  @SuppressWarnings("deprecation")
  private void applySystemBarInsets(final View root, final View content) {
    root.setOnApplyWindowInsetsListener((v, insets) -> {
      int left, top, right, bottom;
      if (Build.VERSION.SDK_INT >= 30) {
        Insets bars = insets.getInsets(
            WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
        left = bars.left;
        top = bars.top;
        right = bars.right;
        bottom = bars.bottom;
        v.setPadding(left, top, right, bottom);
        return WindowInsets.CONSUMED;
      }
      left = insets.getSystemWindowInsetLeft();
      top = insets.getSystemWindowInsetTop();
      right = insets.getSystemWindowInsetRight();
      bottom = insets.getSystemWindowInsetBottom();
      v.setPadding(left, top, right, bottom);
      return insets;
    });
    root.requestApplyInsets();
  }

  @SuppressWarnings("deprecation")
  private void styleSystemBars() {
    getWindow().setStatusBarColor(0xFFFDF8F5);
    getWindow().setNavigationBarColor(0xFFFDF8F5);
    int flags = 0;
    if (Build.VERSION.SDK_INT >= 23) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
    if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
    getWindow().getDecorView().setSystemUiVisibility(flags);
  }

  // ------------------------------------------------------------------ helpers

  private void toast(String message) {
    runOnUiThread(() -> Toast.makeText(this, message, Toast.LENGTH_LONG).show());
  }

  private static String normalizeAccept(String accept) {
    if (accept == null) return null;
    String a = accept.trim().toLowerCase(Locale.ROOT);
    if (a.isEmpty()) return null;
    if (a.startsWith(".")) {
      switch (a) {
        case ".jpg": case ".jpeg": return "image/jpeg";
        case ".png": return "image/png";
        case ".webp": return "image/webp";
        case ".gif": return "image/gif";
        case ".csv": return "text/csv";
        case ".txt": return "text/plain";
        case ".zip": return "application/zip";
        case ".xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        case ".xls": return "application/vnd.ms-excel";
        case ".json": return "application/json";
        default: return null;
      }
    }
    return a.contains("/") ? a : null;
  }

  private static String sanitizeName(String name) {
    String safe = (name == null || name.trim().isEmpty()) ? "kim-grade-export" : name.trim();
    safe = safe.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]+", "-").replaceAll("\\s+", " ").trim();
    if (safe.isEmpty()) safe = "kim-grade-export";
    if (safe.length() > 150) safe = safe.substring(safe.length() - 150);
    return safe;
  }

  private void clearExport() {
    exportBytes = null;
  }

  @Override
  protected void onActivityResult(int request, int result, Intent data) {
    super.onActivityResult(request, result, data);

    if (request == REQ_FILE && chooser != null) {
      ArrayList<Uri> selected = new ArrayList<>();
      if (result == RESULT_OK && data != null) {
        ClipData clips = data.getClipData();
        if (clips != null) {
          for (int i = 0; i < Math.min(clips.getItemCount(), 200); i++) {
            Uri u = clips.getItemAt(i).getUri();
            if (u != null) selected.add(u);
          }
        } else if (data.getData() != null) {
          selected.add(data.getData());
        }
      }
      chooser.onReceiveValue(selected.isEmpty() ? null : selected.toArray(new Uri[0]));
      chooser = null;
      return;
    }

    if (request == REQ_SAVE) {
      if (result == RESULT_OK && data != null && data.getData() != null && exportBytes != null) {
        final Uri destination = data.getData();
        final byte[] bytes = exportBytes;
        new Thread(() -> {
          try (OutputStream stream = getContentResolver().openOutputStream(destination, "w")) {
            if (stream == null) throw new IOException("no stream");
            stream.write(bytes);
            toast("Đã lưu tệp.");
          } catch (IOException | SecurityException e) {
            toast("Không lưu được tệp. Hãy thử chọn thư mục khác.");
          } finally {
            clearExport();
          }
        }, "ChamPhieu-export").start();
      } else {
        clearExport();
        toast("Đã hủy lưu tệp.");
      }
    }
  }

  @Override
  protected void onDestroy() {
    driveOAuth.clear();
    denyPendingCamera();
    if (chooser != null) chooser.onReceiveValue(null);
    clearExport();
    if (web != null) {
      web.removeJavascriptInterface("CPNative");
      web.destroy();
    }
    super.onDestroy();
  }

  // ------------------------------------------------------------------ JS bridge

  /**
   * Cầu nối cho tệp do app tạo và lệnh in. Tệp được gửi theo từng khối Base64
   * để không phải dựng một chuỗi khổng lồ trong một lần gọi.
   */
  public final class NativeBridge {

    private final ByteArrayOutputStream buffer = new ByteArrayOutputStream();
    private volatile boolean collecting = false;
    private String fileName = "kim-grade-export";
    private String fileMime = "application/octet-stream";

    @JavascriptInterface
    public void authorizeDrive(String requestId) {
      runOnUiThread(() -> {
        if (resumed && !isFinishing()) driveOAuth.start(requestId);
      });
    }

    @JavascriptInterface
    public void begin(String name, String mime, int size) {
      if (collecting) return;
      if (size < 0 || size > MAX_EXPORT) {
        toast("Tệp xuất quá lớn (tối đa 96 MB). Hãy chia nhỏ dữ liệu.");
        return;
      }
      fileName = sanitizeName(name);
      fileMime = (mime != null && mime.matches("[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+"))
          ? mime : "application/octet-stream";
      synchronized (buffer) {
        buffer.reset();
      }
      collecting = true;
    }

    @JavascriptInterface
    public void chunk(String base64) {
      if (!collecting || base64 == null) return;
      byte[] part;
      try {
        part = Base64.decode(base64, Base64.DEFAULT);
      } catch (IllegalArgumentException e) {
        collecting = false;
        toast("Dữ liệu xuất không hợp lệ.");
        return;
      }
      synchronized (buffer) {
        if (buffer.size() + part.length > MAX_EXPORT) {
          collecting = false;
          buffer.reset();
          toast("Tệp xuất vượt 96 MB.");
          return;
        }
        buffer.write(part, 0, part.length);
      }
    }

    @JavascriptInterface
    public void finish() {
      if (!collecting) return;
      collecting = false;
      final byte[] data;
      synchronized (buffer) {
        data = buffer.toByteArray();
        buffer.reset();
      }
      if (data.length == 0) {
        toast("Không có dữ liệu để lưu.");
        return;
      }
      exportBytes = data;
      final String name = fileName;
      final String mime = fileMime;
      runOnUiThread(() -> {
        if (isFinishing()) {
          clearExport();
          return;
        }
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        save.addCategory(Intent.CATEGORY_OPENABLE);
        save.setType(mime);
        save.putExtra(Intent.EXTRA_TITLE, name);
        try {
          startActivityForResult(save, REQ_SAVE);
        } catch (ActivityNotFoundException e) {
          clearExport();
          toast("Không có trình lưu tệp trên máy này.");
        }
      });
    }

    @JavascriptInterface
    public void printPage() {
      runOnUiThread(MainActivity.this::doPrint);
    }

    @JavascriptInterface
    public void toast(String message) {
      MainActivity.this.toast(message);
    }
  }

  private void doPrint() {
    if (web == null || web.getUrl() == null || !web.getUrl().startsWith(BASE) || isFinishing()) return;
    final String printUrl = web.getUrl();
    try {
      final PrintDocumentAdapter delegate = web.createPrintDocumentAdapter("KIM-Cham-Phieu");
      PrintDocumentAdapter adapter = new PrintDocumentAdapter() {
        @Override
        public void onStart() {
          delegate.onStart();
        }

        @Override
        public void onLayout(PrintAttributes oldAttrs, PrintAttributes newAttrs,
            CancellationSignal signal, LayoutResultCallback callback, Bundle extras) {
          delegate.onLayout(oldAttrs, newAttrs, signal, callback, extras);
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor destination,
            CancellationSignal signal, WriteResultCallback callback) {
          delegate.onWrite(pages, destination, signal, callback);
        }

        @Override
        public void onFinish() {
          try {
            delegate.onFinish();
          } finally {
            if (web != null && !isFinishing() && printUrl.equals(web.getUrl())) {
              web.evaluateJavascript("window.dispatchEvent(new Event('afterprint'))", null);
            }
          }
        }
      };
      PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
      pm.print(getString(getApplicationInfo().labelRes), adapter, null);
    } catch (RuntimeException e) {
      if (web != null) {
        web.evaluateJavascript("window.dispatchEvent(new Event('afterprint'))", null);
      }
      toast("Không mở được dịch vụ in.");
    }
  }
}
