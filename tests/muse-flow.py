"""Luồng đánh giá bằng Muse AI: mock API, báo cáo Markdown, chép lời nhắc, dán câu trả lời, lỗi xác thực."""
import json

from playwright.sync_api import expect, sync_playwright

CHAT_URL = "**/chat/completions"

REPORT_MD = "\n".join([
    "## 1. Tổng quan",
    "Điểm trung bình **5,75** trên 4 bài; 50% đạt từ 5 điểm trở lên.",
    "",
    "## 2. Điểm mạnh",
    "- Phần I các câu đầu ổn định.",
    "",
    "| Câu | Tỉ lệ đúng |",
    "| --- | ---: |",
    "| II.2 | 50% |",
    "",
    "Thread: https://muse.ai/thread/flow-001",
])

SEED_JS = """async () => {
  const st = await import('./js/state.js');
  const gr = await import('./js/grader.js');
  const sections = gr.cloneSections('3part');
  const exam = {
    id: 'exam_muse_flow',
    name: 'Kiểm tra Muse thử',
    sections,
    keys: {
      '101': {
        part1: Array(sections.part1.count).fill('A'),
        part2: Array(sections.part2.count).fill('DSDS'),
        part3: Array(sections.part3.count).fill('2'),
      },
    },
  };
  await st.saveExam(exam);
  const students = [
    { sbd: '00001001', name: 'Nguyễn Văn An', className: '12A1', room: 'P01' },
    { sbd: '00001002', name: 'Trần Thị Bích', className: '12A1', room: 'P01' },
    { sbd: '00001003', name: 'Lê Văn Cường', className: '12A2', room: 'P02' },
    { sbd: '00001004', name: 'Phạm Thị Dung', className: '12A2', room: 'P02' },
  ];
  for (const s of students) await st.saveStudent(s);
  const p1 = (right) => Array.from({ length: sections.part1.count }, (_, i) => (i < right ? 'A' : 'B'));
  const p2 = (rows) => rows.map((r) => r.split(''));
  const p3 = (right) => Array.from({ length: sections.part3.count }, (_, i) => (i < right ? '2' : '3'));
  const answerSets = [
    { part1: p1(18), part2: p2(['DSDS', 'DSDS', 'DSDS', 'DSDS']), part3: p3(6) },
    { part1: p1(14), part2: p2(['DSDS', 'DSDS', 'DSDA', 'DSDA']), part3: p3(4) },
    { part1: p1(10), part2: p2(['DSDS', 'DSSA', 'DSAA', 'AAAA']), part3: p3(2) },
    { part1: p1(4), part2: p2(['AAAA', 'AAAA', 'AAAA', 'AAAA']), part3: p3(0) },
  ];
  for (let i = 0; i < students.length; i += 1) {
    const g = gr.gradeResult(exam, '101', answerSets[i]);
    await st.upsertResult({
      examId: exam.id,
      code: '101',
      sbd: students[i].sbd,
      score: g.score,
      max: g.max,
      detail: g.detail,
      answers: answerSets[i],
    });
  }
  await st.setActiveExam(exam.id);
  return {
    examId: exam.id,
    results: st.state.results.filter((r) => r.examId === exam.id).length,
    max: gr.totalMax(exam, '101'),
  };
}"""


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        context = browser.new_context(viewport={"width": 1280, "height": 900})
        context.grant_permissions(["clipboard-read", "clipboard-write"])
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto("http://localhost:5218/#/stats")
        expect(page.locator("#view")).to_be_visible()

        seeded = page.evaluate(SEED_JS)
        assert seeded["results"] == 4 and seeded["max"] == 10, seeded
        page.reload()
        expect(page.locator(".page-head h1")).to_have_text("Thống kê")

        mock = {"calls": [], "status": 200}

        def cors_headers(route, with_type=True):
            requested = route.request.headers.get("access-control-request-headers", "authorization, content-type")
            headers = {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "POST, OPTIONS",
                "Access-Control-Allow-Headers": requested,
                "Access-Control-Max-Age": "600",
            }
            if with_type:
                headers["Content-Type"] = "application/json"
            return headers

        def chat_route(route):
            request = route.request
            if request.method == "OPTIONS":
                route.fulfill(status=204, headers=cors_headers(route, with_type=False), body="")
                return
            mock["calls"].append({
                "url": request.url,
                "headers": request.headers,
                "body": request.post_data_json,
            })
            if mock["status"] == 200:
                payload = {
                    "model": "muse-spark-1.3",
                    "choices": [{"message": {"content": REPORT_MD}}],
                    "usage": {"prompt_tokens": 120, "completion_tokens": 336, "total_tokens": 456},
                }
                route.fulfill(status=200, headers=cors_headers(route), body=json.dumps(payload, ensure_ascii=False))
            else:
                payload = {"error": {"message": "Invalid API key sk-test-muse-flow"}}
                route.fulfill(
                    status=mock["status"],
                    headers=cors_headers(route),
                    body=json.dumps(payload, ensure_ascii=False),
                )

        page.route(CHAT_URL, chat_route)

        page.get_by_role("button", name="Đánh giá bằng Muse AI").click()
        dialog = page.get_by_role("dialog", name="Đánh giá bằng Muse AI")
        expect(dialog).to_be_visible()
        scope = dialog.locator(".muse-scope")
        expect(scope).to_contain_text("Kiểm tra Muse thử")
        expect(scope).to_contain_text("Toàn bộ bài đã chấm")
        expect(scope).to_contain_text("chỉ gửi mã HS01")
        warnings = dialog.locator(".muse-warnings")
        expect(warnings).to_contain_text("Cỡ mẫu nhỏ (4 bài)")
        expect(warnings).to_contain_text("Phân tích gộp 2 lớp (12A1, 12A2)")

        # Máy localhost mặc định chọn Muse Gateway; thiếu khóa thì báo lỗi ngay, không gọi mạng.
        expect(dialog.get_by_label("Mẫu kết nối Muse")).to_have_value("gateway")
        analyze_btn = dialog.get_by_role("button", name="Phân tích bằng Muse")
        analyze_btn.click()
        expect(dialog.locator(".muse-notice.error")).to_contain_text("Cần nhập API key cho Muse Gateway")
        assert len(mock["calls"]) == 0, mock["calls"]

        # Chuyển sang Meta API (gọi trực tiếp từ trình duyệt), nhập khóa và kiểm tra xem trước.
        dialog.get_by_label("Mẫu kết nối Muse").select_option("meta")
        expect(dialog.get_by_label("Địa chỉ API Muse")).to_have_value("https://api.meta.ai/v1")
        expect(dialog.get_by_label("Model Muse")).to_have_value("muse-spark-1.3")
        dialog.get_by_label("API key Muse").fill("sk-test-muse-flow")

        names_check = dialog.get_by_label("Gửi kèm họ tên và SBD học sinh")
        names_check.check()
        expect(scope).to_contain_text("gửi kèm họ tên và SBD")
        names_check.uncheck()
        expect(scope).to_contain_text("chỉ gửi mã HS01")

        # Gọi Muse (mock) và hiển thị báo cáo Markdown.
        analyze_btn.click()
        report = dialog.locator(".muse-report")
        expect(report.locator("h2").first).to_have_text("1. Tổng quan")
        expect(report).to_contain_text("Điểm trung bình")
        expect(report.locator("strong", has_text="5,75")).to_be_visible()
        expect(report.locator(".muse-table-wrap table")).to_be_visible()
        expect(report.locator("td", has_text="50%")).to_be_visible()
        thread_link = dialog.get_by_role("link", name="Mở thread trên Muse.ai")
        expect(thread_link).to_have_attribute("href", "https://muse.ai/thread/flow-001")
        meta_line = dialog.locator(".muse-result-meta")
        expect(meta_line).to_contain_text("muse-spark-1.3")
        expect(meta_line).to_contain_text("456 token")

        assert len(mock["calls"]) == 1, mock["calls"]
        call = mock["calls"][0]
        assert call["url"] == "https://api.meta.ai/v1/chat/completions", call["url"]
        assert call["headers"].get("authorization") == "Bearer sk-test-muse-flow", call["headers"]
        body = call["body"]
        assert body["model"] == "muse-spark-1.3", body
        assert body["stream"] is False, body
        assert [m["role"] for m in body["messages"]] == ["system", "user"], body["messages"]
        user_text = body["messages"][1]["content"]
        assert '"cheDoHocSinh":"anDanhMaHS"' in user_text
        assert '"ma":"HS01"' in user_text
        assert "Nguyễn Văn An" not in user_text and "00001001" not in user_text
        assert '"diemTrungBinh":5.75' in user_text

        stored = json.loads(page.evaluate("localStorage.getItem('kim-grade:muse:v1')"))
        assert stored["profile"] == "meta" and stored["apiKey"] == "sk-test-muse-flow", stored

        # Chép lời nhắc thủ công: ẩn danh, có JSON số liệu.
        dialog.get_by_role("button", name="Chép lời nhắc").click()
        expect(dialog.locator(".muse-notice.info")).to_contain_text("Đã chép lời nhắc Muse")
        prompt = page.evaluate("navigator.clipboard.readText()")
        assert "Dữ liệu JSON:" in prompt, prompt[:200]
        assert '"cheDoHocSinh":"anDanhMaHS"' in prompt
        assert "Nguyễn Văn An" not in prompt and "00001001" not in prompt

        # Dán câu trả lời thủ công (không gọi API).
        dialog.get_by_role("button", name="Dán câu trả lời").click()
        paste_area = dialog.get_by_label("Câu trả lời Muse")
        expect(paste_area).to_be_visible()
        dialog.get_by_role("button", name="Hiển thị báo cáo").click()
        expect(dialog.locator(".muse-notice.error")).to_contain_text("Chưa dán câu trả lời của Muse")
        paste_area.fill("\n".join([
            "## 1. Tổng quan",
            "Báo cáo dán tay: cần chữa **Phần II** câu 2 cho nhóm HS03, HS04.",
            "",
            "Thread: https://muse.ai/thread/paste-999",
        ]))
        dialog.get_by_role("button", name="Hiển thị báo cáo").click()
        expect(report).to_contain_text("Báo cáo dán tay")
        expect(report.locator("strong", has_text="Phần II")).to_be_visible()
        expect(dialog.get_by_role("link", name="Mở thread trên Muse.ai")).to_have_attribute(
            "href", "https://muse.ai/thread/paste-999"
        )
        assert len(mock["calls"]) == 1, "dán tay không được gọi thêm API"

        # Lỗi xác thực: báo tiếng Việt, che API key, giữ nguyên báo cáo cũ.
        mock["status"] = 401
        analyze_btn.click()
        error_notice = dialog.locator(".muse-notice.error")
        expect(error_notice).to_contain_text("Muse từ chối xác thực (HTTP 401)")
        expect(error_notice).to_contain_text("***")
        assert "sk-test-muse-flow" not in error_notice.inner_text()
        assert len(mock["calls"]) == 2, mock["calls"]
        expect(report).to_contain_text("Báo cáo dán tay")

        # Kiểm tra kết nối ngắn từ nút trong Cài đặt.
        mock["status"] = 200
        dialog.get_by_role("button", name="Lưu & kiểm tra kết nối").click()
        expect(dialog.locator(".muse-settings-status")).to_contain_text("Kết nối OK · muse-spark-1.3")
        assert len(mock["calls"]) == 3, mock["calls"]

        page.keyboard.press("Escape")
        expect(dialog).not_to_be_visible()
        assert not errors, errors
        browser.close()
    print("OK: đánh giá bằng Muse AI — báo cáo, chép lời nhắc, dán câu trả lời, lỗi xác thực")


if __name__ == "__main__":
    main()
