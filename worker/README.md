# KIM Grade trên Cloudflare — Worker proxy AI giấu API key

Thư mục này chứa một Cloudflare Worker nhỏ làm cầu nối giữa KIM Grade và
các dịch vụ AI miễn phí. Lý do cần nó: trang web tĩnh trên GitHub Pages
**không giấu được API key** — ai xem mã nguồn cũng thấy. Worker nằm giữa:

```
KIM Grade (trình duyệt)  ->  Worker này (giữ key trong Cloudflare Secrets)
                          ->  Groq / Gemini / OpenRouter / Meta / Workers AI
```

Worker không lưu nội dung hội thoại, không đổi định dạng OpenAI-compatible
mà app đang dùng, và chấm bài vẫn chạy hoàn toàn offline như cũ — Worker
chỉ được gọi khi thầy bấm **Đánh giá bằng Muse AI** trong màn Thống kê.

## Dịch vụ Cloudflare đã dùng / không dùng

| Dịch vụ | Dùng? | Lý do |
| --- | --- | --- |
| Workers | **Có** | Proxy giấu key, chạy gói free, không máy chủ riêng |
| Workers AI (binding `AI`) | **Có (tùy chọn)** | Gọi model trên hạ tầng Cloudflare, không cần key ngoài |
| Pages + `_headers` | **Có (tùy chọn)** | Thêm header bảo mật/cache nếu chuyển host từ GitHub Pages sang Cloudflare Pages |
| R2 / D1 / Durable Objects | Không | Sẽ phá thiết kế offline-first + dữ liệu chỉ nằm trên máy giáo viên; chỉ hợp nếu về sau làm đồng bộ nhiều máy có tài khoản |
| Web Analytics, Turnstile | Không | App không có đăng nhập/form công khai và chủ trương không analytics |

## Cách deploy (4 bước)

### 1. Lấy một API key free (chọn một là đủ)
- **Groq** (nhanh, hợp tiếng Việt): https://console.groq.com/keys
- **Gemini** (Google AI Studio): https://aistudio.google.com/apikey
- **OpenRouter**: https://openrouter.ai/keys (chọn model đuôi `:free`)
- **Meta**: như hướng dẫn trong màn Cài đặt kết nối AI của app.

Nếu không muốn lấy key ngoài, bỏ qua bước này và dùng Workers AI.

### 2. Đăng nhập Cloudflare và đặt secret
```powershell
cd worker
npx wrangler login
npx wrangler secret put GROQ_API_KEY
```
Thay `GROQ_API_KEY` bằng `GEMINI_API_KEY` / `OPENROUTER_API_KEY` / `META_API_KEY`
tùy provider đã chọn. Muốn ép provider (mặc định tự chọn Groq → Gemini →
OpenRouter → Meta → Workers AI), sửa `AI_PROVIDER` trong `wrangler.toml`.

Tùy chọn: đặt thêm token riêng cho Worker (khuyên dùng nếu chia sẻ URL cho nhiều giáo viên):
```powershell
npx wrangler secret put WORKER_TOKEN
```

### 3. Deploy
```powershell
npx wrangler deploy
```
Wrangler in ra URL dạng `https://kim-grade-ai.<tên-tài-khoản>.workers.dev`.
Kiểm tra nhanh: mở `<url>/health` trong trình duyệt, phải thấy `"ok": true`
và `providers` đúng provider vừa đặt secret.

### 4. Dán vào KIM Grade
Trong app: **Thống kê → Đánh giá bằng Muse AI → Cài đặt kết nối Muse AI**,
chọn mẫu **Tùy chỉnh**:
- Endpoint: `https://kim-grade-ai.<tên-tài-khoản>.workers.dev/v1`
- Model: giữ `muse-chat` (Worker tự đổi sang model mặc định của provider),
  hoặc điền model cụ thể của provider (ví dụ `llama-3.3-70b-versatile` với Groq).
- API key: để trống nếu không đặt `WORKER_TOKEN`; nếu có đặt thì điền
  đúng token đó vào ô API key.
- Bấm **Lưu & kiểm tra kết nối**. Muốn thử ngay không cần key: đặt
  `AI_PROVIDER = "workers-ai"` trong `wrangler.toml` rồi deploy lại — Worker
  sẽ dùng binding Workers AI sẵn có.

## Bảo mật & giới hạn cần biết
- Secret chỉ nằm trong Cloudflare (mã hóa phía máy chủ), không có trong
  repo, không có trong tệp sao lưu ZIP. Đừng bao giờ dán key thật vào
  `wrangler.toml` hay commit file `.env`.
- Mặc định Worker chỉ nhận request từ `kimkenpkl.github.io` và `localhost`
  các cổng dev của dự án (sửa `ALLOWED_ORIGINS` nếu dùng domain riêng).
- Rate-limit hiện tại là bộ đếm trong bộ nhớ theo IP (30 yêu cầu/phút) —
  đây là lớp chống lạm dụng cơ bản; quota thật vẫn là quota của từng
  provider và hạn mức gói free trên dashboard Cloudflare lúc deploy.
  Muốn giới hạn dùng chung chính xác theo IP thì bật KV như chú thích
  trong `wrangler.toml`.
- Worker không đọc/ghi dữ liệu học sinh: nó chỉ chuyển tiếp bản tóm tắt
  số liệu đã ẩn danh mà app gửi lên (mặc định `HS01, HS02…` như trước).

## Kiểm thử cục bộ
- Trong gốc repo: `npm test` có test cho Worker (health, CORS, proxy Groq,
  Workers AI, token, trường hợp chưa có provider) — chạy bằng Node, không
  cần tài khoản Cloudflare.
- Chạy thử thật trên máy: `npx wrangler dev` trong thư mục `worker/`.
