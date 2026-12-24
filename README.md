# KIM Grade

`copyright@kimkenpkl`

**[Tải KIM Grade 1.12 cho Android (.apk, bản thử)](https://github.com/KimKenPkl/kim-grade-app/releases/download/v1.12.0/kim-grade-1.12.apk)** — Android 8.0 trở lên. Có thể dùng web nếu không muốn cài.

**Đồng bộ Google Drive cá nhân (tùy chọn, từ bản 1.11):** Mở **Sao lưu & cài đặt → Đồng bộ Google Drive cá nhân**, bấm **Kết nối Google Drive** bằng tài khoản Google của thầy. Ứng dụng chỉ xin quyền `drive.file` (chỉ thấy tệp/thư mục `KIM Grade` do chính nó tạo, không đọc phần còn lại của Drive) và không lưu `client_secret` nào trong app. Lưu bài/đáp án trên máy tính sẽ tự đẩy lên Drive; điện thoại kết nối cùng tài khoản sẽ nhận về khi mở app. Chấm bài trên điện thoại khi có mạng thì tự gửi lên; mất mạng vẫn chấm và lưu trên máy, có mạng lại sẽ tự đẩy (trạng thái hiện **Chờ đồng bộ** / **Đã đồng bộ**). Ảnh phiếu chỉ tải về khi mở chi tiết bài. Hai bên cùng sửa một kỳ thi/bài thành hai bản khác nhau thì app báo xung đột để chọn giữ bản máy hay bản Drive, không ghi đè âm thầm. Khi đã kết nối, nút **Lưu vào KIM Vault** ở Bảng điểm tải gói ZIP lên Drive, đọc lại so SHA-256 rồi mới thay bản cũ cùng kỳ thi. Có **Đổi tài khoản Drive** (dữ liệu Drive cũ giữ nguyên) và **Ngắt kết nối** (dữ liệu trên Drive và trên máy không bị xoá). Không kết nối vẫn chấm và lưu ZIP bình thường.

**KIM Vault (ngoại tuyến):** Trong **Bảng điểm**, chọn kỳ thi rồi bấm **Lưu vào KIM Vault** để tải ZIP chứa Excel, các ảnh phiếu đã lưu, PDF ghép từ ảnh (nếu có) và dữ liệu kỳ thi. Dùng **Sao lưu → Mở gói KIM Vault** để khôi phục thành một kỳ thi mới, không ghi đè dữ liệu. Không tự tải lên mạng hoặc xóa ảnh trên máy.

**[Mở KIM Grade](https://kimkenpkl.github.io/kim-grade/)** → **Kiểm tra** → **Tạo bài mới** (dấu +) → chọn loại phiếu và nhập Excel SmartTest / YoungMix (`.xlsx`) hoặc nhập đáp án bằng tay → lưu đáp án → **Chấm bài** → **Bảng điểm** để tải Excel/CSV hoặc xem tổng hợp.

File Excel chỉ cung cấp đáp án, không mang theo thang điểm. Hãy kiểm tra cấu trúc đề và thang điểm của loại phiếu trước khi chấm. Để chấm qua ảnh, dùng phiếu in từ KIM Grade. Có nhu cầu chấm tập trung nhiều môn, nhiều mã đề, nhiều phòng? Bật **Chấm tập trung (Limited)** khi tạo bài — xem mục 4.

**Chia sẻ đáp án bằng chữ (từ bản 1.7):** Mở bài có cấu hình phù hợp → **Nhập / xuất đáp án** → **Excel → Mã đáp án** để chuyển bảng Excel ngay trên thiết bị, hoặc **Chép mã đáp án** để chia sẻ mã đề đang chọn. Bên nhận mở bài chấm, chọn **Dán mã đáp án**, dán nguyên chuỗi `KGKEY1:` và kiểm tra mã đề, số câu trước khi nạp. App hỏi trước khi thay đáp án trùng mã. Bấm **Lưu đáp án** để lưu vào bài. Chuỗi không chứa thang điểm, không được mã hóa bảo mật; chỉ gửi cho người phụ trách chấm.

Chấm phiếu trắc nghiệm **ngay trong trình duyệt** — mở web là dùng, không đăng nhập, không máy chủ, không giới hạn lượt chấm.

In phiếu A4 → chụp ảnh bằng điện thoại → bộ đọc tìm 4 ô định vị, chỉnh phối cảnh, đọc bong bóng → lưu điểm, phổ điểm và phân tích từng câu. Toàn bộ dữ liệu nằm trong IndexedDB của máy bạn; ảnh phiếu cũng ở đó, không tải lên đâu cả.

> Bản viết lại độc lập, lấy cảm hứng từ nhu cầu thực tế của giáo viên Việt Nam khi dùng các công cụ chấm phiếu hiện có. Không sao chép mã nguồn, không liên kết với ChamPro/HienSoft hay bất kỳ sản phẩm nào khác. Mã nguồn mở MIT.

---

## 1. Vì sao có bản này

Tôi dùng thử một công cụ chấm phiếu phổ biến (ChamPro) và ghi lại 7 điểm yếu ảnh hưởng trực tiếp tới công việc của giáo viên. Bản này giữ lại phần tốt (đúng cấu trúc đề 3 phần của Bộ GD&ĐT, nhận nhiều mã đề, chấm được đáp án đồng nghĩa) và xử lý từng điểm yếu.

| Điểm yếu quan sát được | Cách KIM Grade xử lý |
| --- | --- |
| Dữ liệu nằm trong `localStorage` dạng JSON thuần: xoá cache là mất, dữ liệu lớn thì chậm, ai mở máy cũng đọc được | **IndexedDB**, mỗi bản ghi một object; ảnh phiếu lưu dạng Blob trong store riêng, không nhồi vào JSON |
| Đồng bộ qua một worker `*-staging` — hạ tầng thử nghiệm, tài khoản trả phí vẫn báo "chưa được mở đồng bộ" | **Không có đồng bộ**. Không có gì để hỏng. Sao lưu bằng **một tệp ZIP** (`data.json` + `manifest.json` có SHA-256 + `photos/*.jpg`), khôi phục được trên máy khác |
| Phụ thuộc CDN: SheetJS, opencv-js, jsQR, unpkg — mất mạng hoặc CDN đổi là hỏng | **Không dependency**. OMR, ZIP, CSV, SVG, nén ảnh đều viết thuần JS trong repo. Trang tĩnh, tải một lần, chạy offline |
| Lệch phiên bản giữa web v15 / script v24 / APK 14.5 / Play v16 / tài liệu 1.4.17 | Một bản web cài được trên điện thoại; service worker ưu tiên mạng, dùng bản lưu khi offline |
| Thanh toán thủ công qua chuyển khoản + Zalo, không rõ trạng thái kích hoạt | **Miễn phí, không tài khoản, không giới hạn lượt chấm**. Không có gì để mua |
| Không có CSP/HSTS trên trang thanh toán và trang chấm | Trang tĩnh không form đăng nhập, không cookie, không gọi API ra ngoài. Không có bí mật nào để đánh cắp |
| Sửa đáp án sau khi chấm phải sửa từng bài | **Chấm lại toàn bộ kỳ thi** một nút: đổi đáp án xong, mọi bài được tính lại và báo số bài thay đổi điểm |

Thêm bốn thứ bản gốc chưa có:

- **Soát trước khi lưu**: mỗi ảnh hiện ảnh gốc bên cạnh form đáp án, cảnh báo tô 2 ô, tô mờ, và bấm một cảnh báo là nhảy đúng câu đó.
- **Thống kê dạy học**: phổ điểm thang 10, trung vị, độ lệch chuẩn, tỉ lệ đúng từng câu, câu khó nhất, so sánh theo lớp.
- **Đánh giá tình hình học tập bằng Muse AI (tùy chọn)**: bấm một nút trong Thống kê để Muse tóm tắt phổ điểm, câu khó và gợi ý chữa bài thành báo cáo Markdown; mặc định chỉ gửi mã ẩn danh HS01, HS02…, có sẵn cách chép lời nhắc làm thủ công nếu không muốn gọi API.
- **Sao lưu có kiểm tra toàn vẹn**: manifest kèm SHA-256, khôi phục sai tệp là báo lỗi rõ ràng thay vì ghi đè dữ liệu.

## 2. So sánh nhanh

Thông tin về sản phẩm khác lấy từ trang công khai của họ (12/2026), có thể đã thay đổi.

| | **KIM Grade** | ChamPro | chamthi.com / chamnhanh.net | ZipGrade | Gradescope |
| --- | --- | --- | --- | --- | --- |
| Tài khoản | Không | Có | Có | Có | Có |
| Dữ liệu lưu ở | Máy bạn (IndexedDB) | Máy + sync (staging) | Máy chủ nhà cung cấp | Máy + cloud tài khoản | Cloud |
| Chi phí | 0 | 99.000đ/năm · 299.000đ trọn đời | Theo gói | Miễn phí 100 lượt/tháng · 6,99 USD/năm không giới hạn | Theo khóa học/tổ chức |
| Chạy offline | Có (sau lần tải đầu) | Một phần | Không | Có | Không |
| Phiếu 3 phần (18 TN · 4 Đ/S · 6 ngắn) | Có | Có | Tùy phiếu QM | Không (tự định nghĩa câu) | Không |
| Sửa đáp án rồi chấm lại toàn bộ | Có | Không | Không rõ | Có | Có |
| Phân tích từng câu / phổ điểm | Có | Hạn chế | Có | Có | Rất mạnh |
| Đánh giá học tập bằng AI | Có (Muse AI, tùy chọn) | Không rõ | Không rõ | Không rõ | Không rõ |
| Xuất bảng điểm | CSV | Có | Có | CSV | CSV |
| Phù hợp nhất | Lớp học, chấm nhanh, không muốn phụ thuộc dịch vụ | Lớp học | Trường/lớp có tài khoản | Lớp học quốc tế | Đại học, bài tự luận nộp scan |

Điểm mạnh thật của đối thủ, nói cho công bằng: ZipGrade có app di động mượt và kho phiếu in sẵn; chamthi.com/chamnhanh.net có hệ sinh thái trộn đề, tạo đề, chấm thi và hỗ trợ tiếng Việt; Gradescope chấm cả bài tự luận viết tay và rubric rất tốt. KIM Grade chỉ làm đúng một việc: phiếu trắc nghiệm A4, tại chỗ, không tài khoản.

## 3. Dùng trong 6 bước

1. **Tạo kỳ thi** — đặt tên, chọn phiếu, nhập mã đề (ví dụ `101, 102`). Mỗi mã có bộ đáp án riêng.
2. **Nhập đáp án** — gõ trực tiếp, dán nhanh (`1 A` mỗi dòng), nhập CSV 4 cột `Mã đề, Phần, Câu, Đáp án`, hoặc quét QR đáp án KIM Grade / TNMaker.
3. **In phiếu** — in đúng 100%, A4 dọc, **không** chọn "Fit to page". 4 ô đen ở góc là mốc căn chỉnh.
4. **Quét** — tải nhiều ảnh một lúc hoặc chụp bằng điện thoại. Máy đọc lần lượt; ảnh nào lỗi thì báo lỗi riêng, không chặn cả hàng đợi.
5. **Soát & lưu** — kiểm tra SBD, mã đề, các câu bị cảnh báo; lưu xong tự mở bài kế tiếp.
6. **Đánh giá (tùy chọn)** — mở **Thống kê**, bấm **Đánh giá bằng Muse AI** để xem báo cáo tóm tắt tình hình học tập; dữ liệu học sinh được ẩn danh thành mã `HS01, HS02…` trước khi gửi, hoặc chép lời nhắc sang Muse.ai làm thủ công.

Mẹo để đọc chính xác: nền sáng đều, chụp từ trên xuống thấy đủ 4 góc, tô kín ô, tẩy sạch khi đổi đáp án. Ảnh nghiêng nhẹ vẫn đọc được (đã test 2°); nghiêng quá 20° hoặc giấy cong dễ sai.

## 4. Các loại phiếu

**QR ngay trong KIM Grade:** Trong **Đáp án → Nhập / xuất đáp án → QR đáp án**, tạo mã PNG cho mã đề đang chọn hoặc nhập lại từ ảnh/camera. Ô **QR đáp án** đọc được cả QR định dạng KIM Grade lẫn QR đáp án TNMaker (`{"success":true,"type":6,...}`, mẫu TLTN-BGD-2025-YoungMix, tối đa 9 mã đề mỗi QR, do qr-code.tnmaker.net hoặc trang Trộn đề tạo) — quét lần lượt từng mã QR nếu có nhiều mã. Trong **Chấm bài**, chọn **Chấm từ QR** để đọc bài làm, soát và lưu; có thể tạo QR bài làm từ màn **Nhập tay**. Camera cần HTTPS hoặc localhost. QR chứa dữ liệu gốc, không nên đăng công khai.

**Đáp án nhiều lựa chọn & câu sai đề:** Ở Phần I, bấm lần lượt nhiều chữ cái (A rồi B) để lưu `A|B`: học sinh chọn A, B hoặc cả A và B đều được điểm; tô thêm C hoặc D thì không được điểm. Nút **✓** ở cuối mỗi câu (hoặc ký hiệu `*`) đánh dấu câu sai đề và cho đủ điểm câu đó, kể cả học sinh bỏ trống — áp dụng cho cả Phần I và Phần III (trả lời ngắn). Ô đáp án để trắng là câu không dùng. Lưu đáp án sẽ chấm lại các bài đã lưu của những mã còn trong kỳ thi.

**Phiếu mã đề 3 số:** Khi tạo bài, chọn **Phiếu 3 phần — mã đề 3 số (18/4/6)**. Phiếu có ba cột tô mã đề và giữ số 0 ở đầu (ví dụ `007`). Không dùng mẫu này thay cho phiếu gốc Bộ GDĐT mã 4 số hoặc chế độ Limited.

**Chỉnh phiếu tô:** Mở **Kiểm tra → Mẫu phiếu**, hoặc **Thao tác → Chỉnh phiếu** trên bài dùng mẫu KIM Grade. Có thể sửa hai dòng đầu, xem trước và in A4 hoặc lưu PDF qua hộp thoại in. Các ô tô và mốc định vị không đổi; mẫu Bộ GDĐT vẫn dùng PDF gốc.

**Phiếu tuỳ chỉnh số câu:** Trong **Tạo bài mới → Tuỳ chỉnh**, chọn số câu từng phần (nhập `0` để bỏ phần đó), A–D hoặc A–E và mã đề 3 hoặc 4 số. Xem trước hoặc in thử trước khi tạo bài. Ứng dụng chỉ nhận cấu hình vừa một mặt A4. Thang điểm mặc định là 10 và có thể chỉnh trước khi chấm.

**Mẫu TNMaker:** Khi tạo bài, chọn loại phiếu có nhãn **TNMaker** nếu dùng mẫu gốc QM, UnT hoặc A–E mã đề 4 số. Dùng nút in để mở đúng mẫu trên trang TNMaker, tải PDF và in ở kích thước thực. Trong app, ảnh xem trước chỉ là sơ đồ ô tô; bản in chính thức lấy từ TNMaker. Các bài cũ giữ nguyên bố cục KIM Grade. Phần quét đã được kiểm tra trên ảnh dựng từ vector gốc; hãy soát vài bài chụp thật trước khi bật tự lưu.

### Chấm tập trung (Limited)

Dành cho trường/tổ chấm nhiều môn trong cùng một đợt: một bài duy nhất chứa mọi mã đề của mọi môn, không giới hạn số mã đề hay số môn.

- Khi tạo bài, bật **Chấm tập trung (Limited)**. Chỉ cần chọn điểm mỗi câu mỗi phần; số câu dùng của từng mã được suy ra từ file đáp án.
- Dùng phiếu gốc Bộ GDĐT 2025 (`assets/phieu-goc-bgddt-2025.pdf`) tối đa 40/8/6 câu. Mã đề gồm 4 chữ số, **2 chữ số đầu là mã môn** (01, 02…); tên môn có thể đặt tùy chọn trong “Cài đặt bài”.
- File Excel đáp án tổng hợp có bảng dọc: cột đầu là `Câu\Mã đề`, các mã đề nằm ngang. Câu 1–40 thuộc Phần I, 41–48 Phần II, 49–56 Phần III. **Không xoá số thứ tự câu**, câu không dùng để trắng — KIM Grade tự tính số câu thực dùng của từng mã và bỏ qua câu trống khi chấm.
- Danh sách học sinh (DSHS) có thêm cột **Phòng thi** và **Lớp**; nhập CSV/Excel, tự cập nhật theo SBD (không nhân đôi bản ghi).
- Màn **Chấm bài** cho chọn cả thư mục ảnh scan để chấm hàng loạt; bật **Tự lưu ảnh đọc được** để lưu ngay các bài đủ điều kiện.
- **Bảng điểm** và **Thống kê** lọc theo Môn / Lớp / Phòng; nút **Xuất Excel** tự phân loại thành các sheet theo môn, lớp, phòng thi.

**Phiếu 3 phần** — 10 điểm:

| Phần | Số câu | Thang điểm |
| --- | --- | --- |
| I. Trắc nghiệm | 18 | 0,25đ/câu |
| II. Đúng/Sai | 4 câu × 4 ý | 1 ý 0,1 · 2 ý 0,25 · 3 ý 0,5 · 4 ý 1,0 |
| III. Trả lời ngắn | 6 | 0,25đ/câu, ghi 4 cột ký tự (số và dấu phẩy) |

**Phiếu 120 câu** — 120 câu × 4 lựa chọn, 4 cột × 30 dòng, dùng cho đề dài hoặc thi thử.

**Phiếu 12/4/6** — 12 câu trắc nghiệm × 0,25 điểm, 4 câu đúng/sai theo thang ở trên và 6 câu trả lời ngắn × 0,5 điểm.

Phần II cho phép `*` để bỏ qua một ý khi chấm. Phần III nhận cả `1,5` và `1.5` (nhiều đáp án ngăn bởi `|`), có dung sai tùy chọn (ví dụ ±0,05); nút **✓** (hoặc `*`) cho điểm cả câu kể cả bỏ trống.

### Đánh giá tình hình học tập bằng Muse AI

Trong **Thống kê**, bấm **Đánh giá bằng Muse AI** để nhờ Muse tóm tắt tình hình học tập của phạm vi đang lọc (môn / lớp / phòng thi): phổ điểm, tỉ lệ đạt, điểm mạnh, câu khó, nhóm học sinh cần hỗ trợ và gợi ý chữa bài.

- **Dữ liệu gửi đi:** bản tóm tắt số liệu gọn (phổ điểm, trung bình, trung vị, độ lệch chuẩn, tỉ lệ đúng từng phần / từng câu, nhóm học sinh) — không gửi đề bài, ảnh phiếu hay bài làm gốc.
- **Ẩn danh mặc định:** học sinh được thay bằng mã `HS01, HS02…`; bảng đối chiếu mã ↔ họ tên/SBD chỉ nằm trên máy này. Có thể tích **Gửi kèm họ tên và SBD học sinh** nếu muốn báo cáo gọi tên học sinh.
- **Kết nối:** mở **Cài đặt kết nối Muse AI** trong hộp thoại để chọn mẫu:
  - **Muse Gateway** — `http://127.0.0.1:1412/v1`, model `muse-chat` (mặc định khi chạy `npm run serve` trên localhost).
  - **Meta API** — `https://api.meta.ai/v1`, model `muse-spark-1.3` (mặc định trên trang HTTPS công khai).
  - **Tùy chỉnh** — bất kỳ endpoint OpenAI-compatible `/chat/completions` nào.
  API key chỉ lưu trong `localStorage` của trình duyệt này, không vào IndexedDB, không nằm trong tệp ZIP sao lưu. Nút **Lưu & kiểm tra kết nối** gửi một câu ngắn để thử.
- **Không gọi API trực tiếp:** bấm **Chép lời nhắc**, dán vào một cuộc trò chuyện mới trên Muse.ai, rồi bấm **Dán câu trả lời** để dán kết quả trở lại và bấm **Hiển thị báo cáo**. Cách này không cần API key và không gửi dữ liệu từ trình duyệt.
- Báo cáo trả về được hiển thị dạng Markdown an toàn (escape HTML trước), kèm link **Mở thread trên Muse.ai** nếu gateway trả về `Thread: https://muse.ai/thread/...`.
- Trang HTTPS công khai không gọi được gateway `http://127.0.0.1:1412` (trình duyệt chặn mixed content / private network access), nên mặc định trên web dùng Meta API; muốn dùng gateway local hãy chạy bản local (`npm run serve`).

## 5. OMR chạy thế nào

Không OpenCV, không WASM, không CDN:

1. Chọn cỡ ảnh theo **hồ sơ thiết bị** (mục 5.1): ảnh chụp được vẽ thẳng về ≤1000 px (máy yếu) hoặc ≤1200 px (máy trung bình/mạnh), chuyển xám một lượt cùng lúc thu nhỏ, ngưỡng **Otsu** (thử thêm 4 ngưỡng lệch nếu ảnh sáng/tối).
2. Tìm 4 ô đen định vị ở 4 góc: quét mật độ ô vuông bằng ảnh tích luỹ (nhanh); ảnh khó mới quay lại **connected components** toàn ảnh.
3. Giải **homography 4 điểm** từ toạ độ mm của phiếu in sang toạ độ pixel của ảnh.
4. Với mỗi bong bóng: lấy mẫu vòng trong (r = 1,15 mm) và vòng nền (2,45–3,0 mm), tính độ tương phản.
5. Ngưỡng tô thật ≥ 42, tô mờ ≥ 24; hai ô cùng vượt 90% ngưỡng và sát nhau → cảnh báo "tô 2 ô".

Vì bản in và bộ đọc dùng **cùng một mô tả layout milimét** (`js/layout.js`), không có chuyện "bản in khác bản đọc".

### 5.1 Tối ưu thích ứng theo thiết bị

`js/device.js` đọc tín hiệu phần cứng trình duyệt cho phép (`navigator.deviceMemory`, `hardwareConcurrency`, UA Android/di động) để chọn hồ sơ; không đổi thuật toán chấm hay kết quả đọc.

| Mức | Ảnh quét OMR | Xem trước | Khung camera | Chụp | Nhịp camera | QR (cạnh dài) |
| --- | --- | --- | --- | --- | --- | --- |
| Máy yếu (RAM ≤ 3 GB / Android ít nhân) | 1000 px | 640 px | 600 px cao | 1600 px | 300 ms | 640 px, thử 1200 mỗi 4 khung |
| Máy trung bình (RAM 4 GB / 8 nhân) | 1200 px | 760 px | 720 px cao | 2000 px | 240 ms | 800 px, thử 1400 |
| Máy mạnh (RAM ≥ 8 GB, nhiều nhân) | 1200 px | 760 px | 800 px cao | 2000 px | 180 ms | 960 px, thử 1600 |

- **Tự hạ tiếp khi máy chậm thực tế:** sau 2 ảnh OMR liên tiếp chậm hơn 450 ms, cỡ ảnh giảm ~12% mỗi lần, không bao giờ dưới **960 px** (≈4,6 px/mm, đã kiểm thử không đổi đáp án). Camera tự giãn nhịp tới 700 ms nếu một khung xử lý quá lâu.
- **Khung ngắm camera** chỉ dò 4 ô định vị (`detectMarkers`), bỏ hẳn bước chấm điểm bong bóng mỗi khung.
- **Thu nhỏ ảnh một lần:** `decodeFile` vẽ ảnh trực tiếp về cỡ hồ sơ rồi đưa vào OMR, bỏ lượt 1600 px trung gian trên đường quét.
- **QR** quét ở độ phân giải nhẹ theo hồ sơ, định kỳ thử khung nét hơn để không trượt mã dày; quét ảnh thử lần lượt cỡ nhẹ rồi cỡ dự phòng.

Đo trên máy phát triển (`node tests/bench.mjs`, `node tests/prof.mjs`; số dao động theo tải máy): phiếu 3 phần 840 px ~30–33 ms (trước 50,5 ms); 3360 px ~180–207 ms (trước 217,3 ms); 2310 px ~97–146 ms (trước 122,0 ms); khung camera 511×702 chỉ dò 4 góc ~6 ms. Kết quả chấm giữ nguyên qua 46 test và đối chiếu các cỡ ảnh quét.

## 6. Dữ liệu và quyền riêng tư

- Không đăng nhập, không cookie, không analytics, không gọi mạng sau khi tải trang — trừ khi bạn chủ động bấm **Phân tích bằng Muse** hoặc **Lưu & kiểm tra kết nối** trong hộp thoại Muse AI. Bản APK khai báo quyền `INTERNET` chỉ cho lần gọi chủ động đó; chấm bài và lưu dữ liệu vẫn chạy hoàn toàn ngoại tuyến.
- Kỳ thi, học sinh, bài chấm: IndexedDB. Ảnh phiếu: Blob trong store `photos`.
- **Muse AI (tùy chọn):** chỉ khi bạn bấm phân tích, một bản tóm tắt số liệu mới được gửi tới API bạn chọn (Muse Gateway local, Meta API hoặc endpoint tùy chỉnh qua HTTPS). Mặc định học sinh được ẩn danh thành `HS01, HS02…`; tắt mặc định ô gửi họ tên/SBD. API key chỉ nằm trong `localStorage` của trình duyệt này, không vào IndexedDB và không vào tệp ZIP sao lưu. Từ trang HTTPS (`kimkenpkl.github.io`), trình duyệt chặn gọi `http://127.0.0.1:1412` nên mặc định dùng Meta API; muốn dùng gateway local hãy chạy bản local. Trong APK, API Muse cần là địa chỉ HTTPS công khai (Meta API hoặc tùy chỉnh); gateway `127.0.0.1` chỉ dùng trên bản chạy local.
- **Sao lưu ZIP** ở màn Sao lưu: `data.json` + `manifest.json` (SHA-256) + `photos/*.jpg`. Khôi phục sẽ thay toàn bộ dữ liệu hiện có, và có kiểm tra toàn vẹn trước khi ghi.
- **Giao diện:** vào **Sao lưu → Giao diện → Hiệu ứng kính** để chỉnh độ trong suốt, độ mờ và tương phản. Đặt độ trong suốt về 0% để dùng nền đặc. Cài đặt lưu trên máy và không thay đổi phiếu in.
- **Hồ sơ học sinh:** vào **Học sinh → Hồ sơ** để xem điểm qua các kỳ, lọc theo môn và đối chiếu các lỗi xuất hiện trong nhiều bài. Dữ liệu lấy từ bài đã chấm trùng SBD; không gửi lên AI. Cùng số thứ tự câu không có nghĩa là cùng nội dung giữa các đề.
- **Giấu API key bằng Cloudflare Worker (tùy chọn):** triển khai thư mục `worker/` (xem `worker/README.md`) để key chỉ nằm trong Cloudflare Secrets phía máy chủ; app gọi Worker bằng endpoint dạng `https://<worker>.workers.dev/v1` trong Cài đặt kết nối Muse AI, không cần lưu key AI thật trong trình duyệt.
- Xoá dữ liệu trình duyệt là mất dữ liệu. Hãy xuất ZIP sau mỗi buổi chấm, và bật "lưu trữ bền vững" trong màn Sao lưu.

Giới hạn đã biết: không đồng bộ nhiều máy; không đọc chữ viết tay; phiếu cong mạnh hoặc thiếu góc sẽ báo lỗi thay vì đoán bừa; Phần III chỉ ghi được 4 ký tự mỗi câu.

## 7. Chạy local

```bash
git clone https://github.com/KimKenPkl/kim-grade.git
cd kim-grade
npm run serve          # http://127.0.0.1:5173
npm test               # 46 test layout / chấm điểm / OMR / hồ sơ thiết bị / Excel / sao lưu / ZIP / nhập DSHS / QR / Muse AI
```

Không cần `npm install` — không có dependency.

Triển khai: đẩy lên GitHub, bật Pages (branch `main`, thư mục `/`). Không cần build.

## 8. Cấu trúc

```
index.html            vỏ ứng dụng
css/app.css           giao diện, responsive, không webfont CDN
js/app.js             điều hướng hash, dựng khung
js/layout.js          toạ độ mm của mốc và bong bóng (nguồn sự thật duy nhất)
js/render-svg.js      in phiếu A4 từ layout
js/omr.js             Otsu, connected components, homography, đọc bong bóng, detectMarkers
js/device.js          hồ sơ thiết bị + bộ điều tiết độ phân giải quét thích ứng
js/grader.js          thang điểm 3 phần, đáp án đồng nghĩa, dung sai
js/state.js           API IndexedDB + trạng thái ứng dụng
js/store.js           wrapper IndexedDB
js/key-import.js      nhập đáp án SmartTest/YoungMix và bảng Câu\Mã đề (Limited)
js/student-import.js  đọc bảng DSHS (Họ tên, SBD, Phòng thi, Lớp)
js/xlsx.js            đọc/ghi Excel .xlsx thuần JS (không SheetJS)
js/zip.js             ZIP store + giải nén thuần JS
js/csv.js             CSV RFC 4180 kèm BOM cho Excel
js/backup.js          xuất/khôi phục ZIP có SHA-256
js/qr.js              tạo/đọc QR đáp án KIM Grade và TNMaker (type 6, nhiều mã đề)
js/ai-report.js       gom số liệu học tập, dựng lời nhắc Muse, đọc phản hồi, render Markdown an toàn
js/muse-client.js     gọi API OpenAI-compatible + cài đặt kết nối Muse (localStorage)
js/raster.js          dựng ảnh phiếu tổng hợp cho test OMR
js/ui/*.js            từng màn hình (gồm live-camera.js, muse-panel.js)
assets/               phiếu gốc Bộ GDĐT 2025 (PDF + ảnh xem trước)
tests/run.mjs         46 test không cần trình duyệt
tests/bench.mjs       đo tốc độ OMR / detectMarkers trước-sau tối ưu
tests/prof.mjs        phân rã thời gian từng công đoạn OMR
tests/exam-flow.py    Playwright: tạo bài, nhập đáp án, quét ảnh
tests/limited-flow.py Playwright: luồng chấm tập trung (Limited)
tests/qr-flow.py      Playwright: tạo QR đáp án, quét ảnh QR, chấm bài từ QR
tests/tnmaker-qr-flow.py Playwright: nhập QR đáp án TNMaker nhiều mã đề vào màn Đáp án
tests/muse-flow.py    Playwright: đánh giá Muse AI (mock API, chép lời nhắc, dán tay, lỗi xác thực)
tests/three-code-flow.py Playwright: phiếu 3 phần mã đề 3 số (007)
tests/p3-tick-flow.py Playwright: nút tích ✓ Phần III, khôi phục giá trị cũ, chấm bỏ trống vẫn có điểm
scripts/serve.mjs     máy chủ tĩnh để chạy thử
```

## 9. Giấy phép

MIT. Dùng, sửa, bán lại đều được; giữ nguyên thông báo bản quyền.
