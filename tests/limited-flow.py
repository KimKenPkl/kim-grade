"""Luồng chấm tập trung (Limited): tạo bài → nhập Excel Câu\\Mã đề → lưu → mở lại → xem các màn khác.

Chạy khi scripts/serve.mjs đang nghe cổng 5218.
"""

import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

out = os.environ.get("KIM_GRADE_SCREENSHOTS")
sample = Path(r"C:\Users\LENOVO\AppData\Local\Temp\opencode\tnmaker-inspect\samples\dap-an-tong-hop.xlsx")
assert sample.is_file(), f"Thiếu tệp mẫu: {sample}"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width, height in ((390, 844), (1280, 900)):
        page = browser.new_page(viewport={"width": width, "height": height})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def shot(name):
            if out:
                page.screenshot(path=str(Path(out) / f"{name}-{width}.png"))

        page.goto("http://localhost:5218/#/exams")
        expect(page.get_by_role("heading", name="Kiểm tra", exact=True)).to_be_visible()
        page.get_by_role("button", name="Tạo bài mới", exact=True).click()
        page.get_by_role("button", name="Đổi", exact=True).click()
        picker = page.get_by_role("dialog", name="Chọn mẫu phiếu")
        expect(picker).to_be_visible()
        picker.get_by_role("button", name=re.compile("^BGDĐT 2025")).click()
        form = page.get_by_role("dialog", name="Tạo bài chấm")
        expect(form).to_be_visible()
        form.get_by_label("Tên bài chấm").fill("Hóa 12 tập trung")
        form.get_by_text("Cài đặt thêm", exact=True).click()
        form.get_by_role("switch", name="Chấm tập trung (Limited)", exact=True).check()
        expect(form.get_by_role("button", name="Đổi", exact=True)).to_be_disabled()
        expect(form.get_by_text("Mã đề 4 số · 4 đáp án", exact=True)).to_be_visible()
        expect(form.get_by_role("group", name="Phần I", exact=True)).to_be_visible()
        expect(form.get_by_role("group", name="Phần II", exact=True)).to_be_visible()
        expect(form.get_by_role("group", name="Phần III", exact=True)).to_be_visible()
        form.get_by_label("Lớp", exact=True).fill("12A1")
        shot("limited-create")
        form.get_by_role("button", name="Tạo bài chấm", exact=True).click()

        editor = page.get_by_role("dialog", name="Đáp án", exact=True)
        expect(editor).to_be_visible()
        expect(editor.get_by_role("button", name="0101", exact=True)).to_be_visible()
        editor.get_by_text("Nhập / xuất đáp án", exact=True).click()
        excel_input = editor.get_by_label("Chọn tệp Excel đáp án tổng hợp", exact=False)
        excel_input.set_input_files(str(sample))
        expect(
            editor.get_by_text("Đã đọc 8 mã đề (4 môn). Kiểm tra rồi bấm Lưu đáp án.", exact=True)
        ).to_be_visible()
        for code in ("0111", "0104", "0212", "0221", "0312", "0307", "0401", "0411"):
            expect(editor.get_by_role("button", name=code, exact=True)).to_be_visible()

        editor.get_by_text("Cài đặt bài", exact=True).click()
        editor.get_by_label("Môn 01").fill("Hóa học")
        editor.get_by_label("Môn 02").fill("Sinh học")
        editor.get_by_label("Môn 03").fill("Vật lí")
        editor.get_by_label("Môn 04").fill("Tiếng Anh")

        editor.get_by_role("button", name="0111", exact=True).click()
        expect(editor.get_by_text("Hóa học · dùng 18/4/6 câu", exact=True)).to_be_visible()
        editor.get_by_role("button", name="0212", exact=True).click()
        expect(editor.get_by_text("Sinh học · dùng 24/4/0 câu", exact=True)).to_be_visible()
        editor.get_by_role("button", name="0312", exact=True).click()
        expect(editor.get_by_text("Vật lí · dùng 12/2/6 câu", exact=True)).to_be_visible()
        editor.get_by_role("button", name="0401", exact=True).click()
        expect(editor.get_by_text("Tiếng Anh · dùng 40/0/0 câu", exact=True)).to_be_visible()
        editor.locator(".modal-body").evaluate("(body) => { body.scrollTop = 0; }")
        shot("limited-answers")

        editor.get_by_role("button", name="Lưu đáp án", exact=True).click()
        expect(editor).to_be_hidden()
        expect(page.get_by_text("Chấm tập trung · 8 mã · 4 môn", exact=True)).to_be_visible()
        shot("limited-list")

        page.reload()
        page.get_by_role("button", name="Hóa 12 tập trung", exact=False).click()
        editor = page.get_by_role("dialog", name="Đáp án", exact=True)
        expect(editor).to_be_visible()
        editor.get_by_role("button", name="0111", exact=True).click()
        expect(editor.get_by_text("Hóa học · dùng 18/4/6 câu", exact=True)).to_be_visible()
        editor.get_by_role("button", name="0401", exact=True).click()
        expect(editor.get_by_text("Tiếng Anh · dùng 40/0/0 câu", exact=True)).to_be_visible()
        page.keyboard.press("Escape")
        expect(editor).to_be_hidden()

        page.get_by_text("Thao tác", exact=True).click()
        page.get_by_role("button", name="Chấm bài", exact=True).click()
        expect(page.get_by_role("heading", name="Chấm bài", exact=True)).to_be_visible()
        expect(page.get_by_text("Màn hình này gặp lỗi", exact=True)).to_be_hidden()

        page.goto("http://localhost:5218/#/results")
        expect(page.get_by_role("heading", name="Bảng điểm", exact=True)).to_be_visible()
        expect(page.get_by_text("Màn hình này gặp lỗi", exact=True)).to_be_hidden()
        page.goto("http://localhost:5218/#/stats")
        expect(page.get_by_role("heading", name="Thống kê", exact=True)).to_be_visible()
        expect(page.get_by_text("Màn hình này gặp lỗi", exact=True)).to_be_hidden()
        assert not errors, errors
        print(f"{width}px: limited create / import Excel / save / reload / scan-results-stats OK")
        page.close()
    browser.close()
