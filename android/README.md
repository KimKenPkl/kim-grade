# KIM Grade — bản Android

Vỏ Android (WebView thuần Java, **không Gradle, không AndroidX**) bọc đúng mã web
trong repo. Ứng dụng chạy hoàn toàn tại máy: HTML/CSS/JS nằm trong APK, không có
yêu cầu mạng nào ra ngoài.

- **Gói:** `vn.champhieu.app` — định danh cũ được giữ cố ý để cài đè bản trước, không mất dữ liệu; tên hiển thị vẫn là KIM Grade.
- **Tên hiển thị:** KIM Grade
- **minSdk 26** (Android 8) · **targetSdk 35**
- **Quyền duy nhất:** `android.permission.CAMERA` — chỉ xin khi mở camera ở màn
  quét, chỉ cho luồng video (không micro). Không INTERNET, không bộ nhớ, không vị trí.

## Cấu trúc

```
android/
  AndroidManifest.xml     khai báo gói, quyền camera, activity
  MainActivity.java       WebView, origin HTTPS cục bộ, camera, chọn/lưu tệp, in
  native-bridge.js        hứng <a download> (CSV/ZIP) và lệnh in -> chuyển sang Java
  res/                    tên app (strings.xml), màu thương hiệu, icon (mipmap + adaptive)
scripts/build-android.ps1 đóng gói: web + assets -> aapt -> javac -> d8 -> zipalign -> apksigner
```

## Cách chạy trong app

- **Origin cục bộ:** `https://appassets.androidplatform.net/assets/`.
  `WebViewClient.shouldInterceptRequest` phục vụ tệp từ `assets/www` và chặn mọi
  URL http(s) khác. Vì là origin `https` nên `getUserMedia`, IndexedDB và
  `crypto.subtle` hoạt động bình thường.
- **Camera:** `WebChromeClient.onPermissionRequest` chỉ cấp `RESOURCE_VIDEO_CAPTURE`
  khi trang đang ở màn quét (`#/scan`, kể cả `#/scan?mode=photos`) và chỉ sau khi
  người dùng đồng ý hộp thoại quyền hệ thống.
- **Tải tệp (CSV điểm, ZIP sao lưu):** `native-bridge.js` chặn `<a download>` vì
  WebView không tự tải `blob:`. Tệp được gửi theo từng khối Base64 sang Java rồi
  lưu bằng SAF (`ACTION_CREATE_DOCUMENT`).
- **Chọn tệp (ảnh, CSV, XLSX, ZIP):** `onShowFileChooser` dùng SAF
  (`ACTION_OPEN_DOCUMENT`).
- **In phiếu:** `native-bridge.js` thay `window.open('', '_blank')` của
  `render-svg.js` bằng khung in trong trang rồi gọi `PrintManager`.
- **`sw.js` cố ý không nhúng:** chạy trong WebView sẽ tranh chấp với lớp phục vụ
  asset; app vốn đã offline nên không cần service worker.

## Build

```powershell
pwsh -File scripts/build-android.ps1
```

Kết quả mặc định: `%USERPROFILE%\Downloads\cham-phieu-android\kim-grade-1.2.apk` (thư mục ra và tên khóa ký giữ tên cũ để dùng lại đúng khóa đã ký bản 1.1/1.2).
(kèm `…​.sha256`). Không ghi gì vào repo, không commit, không đẩy lên đâu cả.

Tuỳ chọn:

```powershell
pwsh -File scripts/build-android.ps1 -OutDir D:\download     # đổi nơi ra APK
pwsh -File scripts/build-android.ps1 -KeepWork               # giữ thư mục build tạm để soi lỗi
pwsh -File scripts/build-android.ps1 -ToolsRoot <đường-dẫn> # bộ JDK/SDK khác
```

Bộ công cụ mặc định: `%LOCALAPPDATA%\PhongThi247\AndroidBuild`
(JDK 17 + SDK build-tools 35.0.0 + platform android-35). Khóa ký thử
`cham-phieu-trial.p12` được tạo tự động trong thư mục đó ở lần build đầu — **ngoài
repo**, không bao giờ lọt vào APK.

## Cập nhật app sau khi sửa web

Bản Android không sao chép mã web — build script đọc thẳng `index.html`,
`css/`, `js/`, `icons/`, `manifest.webmanifest` tại thời điểm build. Vì vậy:

1. Sửa mã web trong repo như bình thường (kể cả thêm tệp mới trong `js/`, `css/`).
2. Chạy lại `pwsh -File scripts/build-android.ps1`.
3. APK mới ở `Downloads\cham-phieu-android`, ghi đè tệp cũ cùng tên.
4. Cài đè: `adb install -r <apk>` (cùng khóa ký nên nâng cấp tại chỗ, giữ dữ liệu).

Không cần sửa gì trong `android/`, trừ khi bạn **đổi tên route màn quét** — khi đó
cập nhật `isScannerRoute()` trong `MainActivity.java` (thêm tiền tố mới vào danh
sách `scan | quet | camera`).

Nhớ tăng `android:versionCode` / `android:versionName` trong
`android/AndroidManifest.xml` mỗi lần phát hành bản mới cho giáo viên.

## Cài trên điện thoại

1. Chuyển `kim-grade-1.2.apk` sang máy (cáp, Zalo, Drive…).
2. Mở tệp → cho phép "Cài đặt ứng dụng không rõ nguồn gốc" cho ứng dụng đang mở tệp.
3. Cài xong, mở **KIM Grade**; lần đầu bấm **Chụp phiếu** để cấp quyền camera.

APK ký bằng khóa thử (self-signed) nên hệ thống sẽ cảnh báo nguồn không xác định —
đúng như dự kiến cho bản phát tay, không qua Play Store.
# Google Drive trên Android (từ 1.12)

1. Trong **Google Auth Platform → Clients** của cùng dự án `KIMgrade` đang dùng cho web, tạo client loại **Android**. Package: `vn.champhieu.app`; SHA-1 của APK hiện tại: `28:38:05:AE:C2:93:D7:DF:07:BA:A5:6C:22:05:03:0D:96:4D:59:34`. Nếu ký bằng khóa khác, dùng SHA-1 của khóa đó.
2. Trong **Advanced settings** của client Android, bật **Custom URI scheme** (Google tắt mặc định). Giữ Drive API và danh sách Test users của cùng dự án. Không dùng Client ID loại Web cho bước này.
3. Build với Client ID công khai, không cần `client_secret`:

   ```powershell
   pwsh -File scripts/build-android.ps1 -DriveAndroidClientId '<ANDROID_CLIENT_ID>'
   ```

   Cũng có thể đặt biến `KIM_GRADE_ANDROID_CLIENT_ID`. Không truyền ID thì vẫn build được APK để chấm ngoại tuyến, nhưng không thể kết nối Drive.
4. Cài đè APK đã ký bằng cùng khóa, mở **Sao lưu & cài đặt → Kết nối Google Drive**, chọn Gmail đã thử trên web. Chrome phải được cài và bật. Kiểm tra APK thấy thư mục/bài đã tạo trên web và đồng bộ hai chiều trước khi phát hành; không dùng dữ liệu lớp thật trong lượt thử đầu tiên.

Luồng Android chỉ xin `drive.file`, xác thực qua Chrome Custom Tabs + PKCE S256. Mã xác thực được đổi ở lớp native; access token chỉ giữ trong bộ nhớ và cần kết nối lại khi hết phiên. Giữ bản web và APK trong cùng dự án OAuth để kiểm thử quyền truy cập tệp đã tạo trước đó.
