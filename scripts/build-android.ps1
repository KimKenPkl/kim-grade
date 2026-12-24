<#
.SYNOPSIS
  Đóng gói KIM Grade thành APK Android (WebView thuần Java, không Gradle).

.DESCRIPTION
  Lấy mã web trong repo (index.html, css/, js/, icons/, manifest.webmanifest)
  nhúng vào assets/www, thêm android/native-bridge.js và android/res, rồi
  build bằng đúng bộ Android SDK/JDK đã có sẵn trên máy:
  aapt -> javac -> d8 -> zipalign -> apksigner.

  Mọi bước chạy trong thư mục tạm ngoài repo. APK ra thư mục Downloads (mặc
  định), KHÔNG ghi vào repo, KHÔNG commit, KHÔNG đẩy lên đâu cả.

.EXAMPLE
  pwsh -File scripts/build-android.ps1
  pwsh -File scripts/build-android.ps1 -OutDir D:\download -KeepWork
#>
[CmdletBinding()]
param(
  # Bộ công cụ Android (JDK + SDK) đã giải nén sẵn.
  [string]$ToolsRoot = (Join-Path $env:LOCALAPPDATA 'PhongThi247\AndroidBuild'),
  # Nơi đặt APK. Mặc định: Downloads\cham-phieu-android
  [string]$OutDir = (Join-Path $env:USERPROFILE 'Downloads\cham-phieu-android'),
  # Giữ lại thư mục build tạm để soi lỗi.
  [switch]$KeepWork,
  # Client ID công khai loại Android, thuộc cùng dự án Google Cloud với web.
  [string]$DriveAndroidClientId = $env:KIM_GRADE_ANDROID_CLIENT_ID
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repo = Split-Path $PSScriptRoot -Parent
$android = Join-Path $repo 'android'
$manifest = Join-Path $android 'AndroidManifest.xml'

function Fail([string]$message) { throw "build-android: $message" }
function Check-Native([string]$what) {
  if ($LASTEXITCODE -ne 0) { Fail "$what thất bại (mã $LASTEXITCODE)." }
}

# --------------------------------------------------------------- kiểm tra input
foreach ($path in @($manifest, (Join-Path $android 'MainActivity.java'), (Join-Path $android 'native-bridge.js'))) {
  if (-not (Test-Path $path)) { Fail "thiếu tệp nguồn: $path" }
}
if (-not (Test-Path $ToolsRoot)) { Fail "không thấy bộ công cụ Android: $ToolsRoot" }

$jdkDir = Get-ChildItem (Join-Path $ToolsRoot 'jdk') -Directory -ErrorAction SilentlyContinue |
  Select-Object -First 1
if (-not $jdkDir) { Fail "không thấy JDK trong $ToolsRoot\jdk" }
$jdk = $jdkDir.FullName

$sdk = Join-Path $ToolsRoot 'sdk'
$bt = Get-ChildItem (Join-Path $sdk 'build-tools') -Directory |
  Sort-Object Name -Descending | Select-Object -First 1
if (-not $bt) { Fail "không thấy build-tools trong $sdk" }
$bt = $bt.FullName

$androidJar = Join-Path $sdk 'platforms\android-35\android.jar'
if (-not (Test-Path $androidJar)) { Fail "không thấy android.jar: $androidJar" }

foreach ($tool in @('aapt.exe', 'd8.bat', 'zipalign.exe', 'apksigner.bat')) {
  if (-not (Test-Path (Join-Path $bt $tool))) { Fail "thiếu $tool trong $bt" }
}

$env:JAVA_HOME = $jdk
$env:PATH = "$jdk\bin;$env:PATH"

# Lấy versionName từ manifest để đặt tên APK.
$versionName = '1.0'
$rawManifest = Get-Content $manifest -Raw -Encoding UTF8
if ($DriveAndroidClientId -and $DriveAndroidClientId -cnotmatch '^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$') {
  Fail 'DriveAndroidClientId không đúng định dạng Google OAuth Client ID.'
}
if ($rawManifest -match 'android:versionName="([^"]+)"') { $versionName = $Matches[1] }
$apkName = "kim-grade-$versionName.apk"

# --------------------------------------------------------------- thư mục tạm
$work = Join-Path $ToolsRoot ('build-' + [guid]::NewGuid().ToString('N'))
$www = Join-Path $work 'assets\www'
$classesDir = Join-Path $work 'classes'
$dexDir = Join-Path $work 'dex'
New-Item -ItemType Directory -Force $www, $classesDir, $dexDir, $OutDir | Out-Null

try {
  Write-Host "== Gộp mã web vào APK ==" -ForegroundColor Cyan

  # Tệp web nằm ở gốc và các thư mục con. sw.js CỐ Ý bỏ: origin là https giả
  # do assets phục vụ, service worker không cần và không nên chạy trong app.
  foreach ($file in @('index.html', 'manifest.webmanifest')) {
    $src = Join-Path $repo $file
    if (-not (Test-Path $src)) { Fail "thiếu tệp web: $file" }
    Copy-Item $src (Join-Path $www $file)
  }
  foreach ($dir in @('css', 'js', 'icons', 'assets')) {
    $src = Join-Path $repo $dir
    if (-not (Test-Path $src)) { Fail "thiếu thư mục web: $dir" }
    Copy-Item $src (Join-Path $www $dir) -Recurse
  }

  # Cầu nối native nằm ở gốc assets (ngoài www), giống bản phongthi247.
  Copy-Item (Join-Path $android 'native-bridge.js') (Join-Path $work 'assets\native-bridge.js')

  $webFiles = (Get-ChildItem $www -Recurse -File).Count
  Write-Host "   $webFiles tệp web đã nhúng"

  Write-Host "== aapt: đóng gói tài nguyên ==" -ForegroundColor Cyan
  $buildRes = Join-Path $work 'res'
  Copy-Item (Join-Path $android 'res') $buildRes -Recurse
  $buildManifest = Join-Path $work 'AndroidManifest.xml'
  if ($DriveAndroidClientId) {
    $clientPrefix = $DriveAndroidClientId.Split('.')[0]
    $scheme = "com.googleusercontent.apps.$clientPrefix"
    $filter = @"
      <intent-filter>
        <action android:name="android.intent.action.VIEW" />
        <category android:name="android.intent.category.DEFAULT" />
        <category android:name="android.intent.category.BROWSABLE" />
        <data android:scheme="$scheme" />
      </intent-filter>
"@
    $rawManifest = $rawManifest.Replace('</activity>', "$filter`n    </activity>")
  } else {
    Write-Warning 'APK chua cau hinh Android OAuth Client ID; cham offline van hoat dong.'
  }
  Set-Content $buildManifest $rawManifest -Encoding utf8
  Set-Content (Join-Path $buildRes 'values\drive.xml') `
    "<resources><string name=`"drive_android_client_id`" translatable=`"false`">$DriveAndroidClientId</string></resources>" -Encoding utf8
  $unsigned = Join-Path $work 'unsigned.apk'
  & (Join-Path $bt 'aapt.exe') package -f `
    -M $buildManifest `
    -S $buildRes `
    -A (Join-Path $work 'assets') `
    -I $androidJar `
    -F $unsigned
  Check-Native 'aapt package'

  Write-Host "== javac: biên dịch MainActivity ==" -ForegroundColor Cyan
  & (Join-Path $jdk 'bin\javac.exe') -encoding UTF-8 -source 8 -target 8 `
    -classpath $androidJar -d $classesDir (Get-ChildItem $android -Filter '*.java' | ForEach-Object FullName)
  Check-Native 'javac'

  Write-Host "== d8: chuyển sang dex ==" -ForegroundColor Cyan
  $classFiles = @(Get-ChildItem $classesDir -Recurse -Filter '*.class' | ForEach-Object FullName)
  & (Join-Path $bt 'd8.bat') --min-api 26 --lib $androidJar --output $dexDir @classFiles
  Check-Native 'd8'

  Push-Location $dexDir
  try {
    & (Join-Path $jdk 'bin\jar.exe') uf $unsigned classes.dex
    Check-Native 'jar (thêm classes.dex)'
  } finally { Pop-Location }

  Write-Host "== zipalign ==" -ForegroundColor Cyan
  $aligned = Join-Path $work 'aligned.apk'
  & (Join-Path $bt 'zipalign.exe') -f 4 $unsigned $aligned
  Check-Native 'zipalign'

  # Khóa ký nằm ngoài repo. Tên tệp cũ được giữ để APK mới ký cùng khóa, nâng cấp tại chỗ và giữ dữ liệu.
  $key = Join-Path $ToolsRoot 'cham-phieu-trial.p12'
  if (-not (Test-Path $key)) {
    Write-Host "== Tạo khóa ký thử (ngoài repo) ==" -ForegroundColor Yellow
    & (Join-Path $jdk 'bin\keytool.exe') -genkeypair -keystore $key -storetype PKCS12 `
      -storepass android -keypass android -alias champhieu `
      -keyalg RSA -keysize 3072 -validity 3650 -dname 'CN=KIM Cham Phieu Trial'
    Check-Native 'keytool'
  }

  Write-Host "== apksigner: ký APK ==" -ForegroundColor Cyan
  $apk = Join-Path $OutDir $apkName
  & (Join-Path $bt 'apksigner.bat') sign --ks $key --ks-key-alias champhieu `
    --ks-pass pass:android --out $apk $aligned
  Check-Native 'apksigner sign'

  Write-Host "== Kiểm tra APK ==" -ForegroundColor Cyan
  & (Join-Path $bt 'apksigner.bat') verify --verbose $apk | Out-Host
  Check-Native 'apksigner verify'

  $badging = & (Join-Path $bt 'aapt.exe') dump badging $apk
  Check-Native 'aapt dump badging'
  $packageLine = ($badging | Select-String -Pattern "^package:" | Select-Object -First 1).Line
  $permLines = $badging | Select-String -Pattern "uses-permission"
  Write-Host $packageLine
  $permLines | ForEach-Object { Write-Host $_.Line }

  # Không được lọt service worker, thư mục test hay khóa vào APK.
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead($apk)
  try {
    $names = $zip.Entries | ForEach-Object { $_.FullName }
    $bad = $names | Where-Object { $_ -match '(^|/)sw\.js$|(^|/)tests/|\.p12$|\.jks$|\.keystore$|native-downloads\.js$' }
    if ($bad) { Fail "APK còn tệp không mong muốn: $($bad -join ', ')" }
    $hasIndex = $names -contains 'assets/www/index.html'
    $hasBridge = $names -contains 'assets/native-bridge.js'
    if (-not $hasIndex -or -not $hasBridge) { Fail 'APK thiếu assets/www/index.html hoặc assets/native-bridge.js' }
    Write-Host "   $($names.Count) mục trong APK, không có sw.js/tests/khóa" -ForegroundColor Green
  } finally { $zip.Dispose() }

  $hash = (Get-FileHash $apk -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  $apkName" | Set-Content (Join-Path $OutDir "$apkName.sha256") -Encoding ascii

  $sizeMb = [math]::Round((Get-Item $apk).Length / 1MB, 2)
  Write-Host ""
  Write-Host "APK:    $apk" -ForegroundColor Green
  Write-Host "Gói:    vn.champhieu.app   ($sizeMb MB)"
  Write-Host "SHA256: $hash"
}
finally {
  if (-not $KeepWork -and (Test-Path $work)) {
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
  }
}
