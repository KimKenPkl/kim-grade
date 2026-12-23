"""Nút tích Phần III (cho điểm cả câu, sai đề): bật/tắt giữ giá trị cũ, lưu, chấm bài bỏ trống vẫn có điểm."""
import re

from playwright.sync_api import expect, sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width, height in ((390, 844), (1280, 900)):
        page = browser.new_page(viewport={"width": width, "height": height})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto("http://localhost:5218/#/exams")
        expect(page.locator(".kg-exams")).to_be_visible()
        page.get_by_role("button", name="Tạo bài mới").click()
        page.get_by_role("button", name="Đổi", exact=True).click()
        picker = page.get_by_role("dialog", name="Chọn mẫu phiếu")
        picker.get_by_role("button", name=re.compile("^BGDĐT 2025")).click()
        create = page.get_by_role("dialog", name="Tạo bài chấm")
        create.get_by_label("Tên bài chấm").fill("Tick III")
        create.get_by_role("button", name="Tạo bài chấm", exact=True).click()

        editor = page.get_by_role("dialog", name="Đáp án", exact=True)
        editor.get_by_role("button", name="0101", exact=True).click()
        tick = editor.get_by_role("button", name="Câu 23: cho điểm cả câu (sai đề)", exact=True)
        cell_input = editor.get_by_label("Phần III, câu 23", exact=True)
        expect(tick).to_have_attribute("aria-pressed", "false")
        cell_input.fill("1,5")
        tick.click()
        expect(tick).to_have_attribute("aria-pressed", "true")
        expect(cell_input).to_have_value("*")
        expect(tick.locator("xpath=..")).to_have_class("key-cell wide kg-p3-cell waived")
        tick.click()
        expect(tick).to_have_attribute("aria-pressed", "false")
        expect(cell_input).to_have_value("1,5")
        tick.click()
        expect(cell_input).to_have_value("*")

        editor.get_by_role("group", name="Phần I, câu 1", exact=True).get_by_role("button", name="A", exact=True).click()
        editor.get_by_role("button", name="Lưu đáp án").click()
        expect(editor).not_to_be_visible()

        page.goto("http://localhost:5218/#/scan")
        page.get_by_role("button", name="Nhập tay").click()
        manual = page.get_by_role("dialog", name="Nhập bài thủ công")
        manual.get_by_label("Số báo danh").fill("00001001")
        manual.get_by_label("Mã đề").fill("0101")
        manual.get_by_role("button", name="Câu 1 chọn A", exact=True).click()
        hint = manual.locator('[data-row="part3|0"] .key-hint')
        expect(hint).to_have_text("Sai đề · đủ điểm")
        expect(hint).to_have_class("key-hint hit")
        manual.get_by_role("button", name="Lưu & bài tiếp").click()
        expect(page.get_by_text("Đã lưu SBD 00001001 · 0,5 điểm", exact=False)).to_be_visible()

        record = page.evaluate("""async () => {
          const { state } = await import('./js/state.js');
          return state.results.find(r => r.sbd === '00001001');
        }""")
        assert record["score"] == 0.5 and record["score"] == record["max"], record
        p3 = record["detail"]["part3"][0]
        assert p3["waiver"] is True and p3["ok"] is True and p3["got"] == "" and p3["points"] == 0.25, p3

        page.goto("http://localhost:5218/#/results")
        expect(page.get_by_role("heading", name="Bảng điểm", exact=True)).to_be_visible()
        page.get_by_role("row", name="00001001", exact=False).click()
        detail = page.get_by_role("dialog", name="Chi tiết bài chấm")
        expect(detail.locator(".breakdown .bd-row.ok").filter(has_text="Sai đề · +0,25đ")).to_be_visible()
        assert not errors, errors
        page.close()
        print(f"OK {width}px: nút tích Phần III, khôi phục giá trị cũ, chấm bỏ trống vẫn có điểm")
    browser.close()
