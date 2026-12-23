"""Run with Playwright for Python while scripts/serve.mjs is listening on 5218."""

import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


out = os.environ.get("KIM_GRADE_SCREENSHOTS")

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width, height in ((390, 844), (1280, 900)):
        page = browser.new_page(viewport={"width": width, "height": height})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def shot(name):
            if out:
                page.screenshot(path=str(Path(out) / f"{name}-{width}.png"))

        page.goto("http://localhost:5218/#/dashboard")
        expect(page.get_by_role("heading", name="Kiểm tra", exact=True)).to_be_visible()
        page.get_by_role("button", name="Menu", exact=True).click()
        expect(page.get_by_role("link", name="Tải app Android (.apk)")).to_be_visible()
        page.keyboard.press("Escape")
        page.get_by_role("button", name="Tạo bài mới").click()
        page.get_by_role("button", name="Đổi", exact=True).click()
        picker = page.get_by_role("dialog", name="Chọn mẫu phiếu")
        expect(picker).to_be_visible()
        expect(picker.get_by_role("tab", name="TN", exact=True)).to_have_attribute("aria-selected", "true")
        bgd_card = picker.get_by_role("button", name=re.compile("^BGDĐT 2025"))
        expect(bgd_card).to_have_attribute("aria-pressed", "true")
        shot("templates")
        bgd_card.click()
        form = page.get_by_role("dialog", name="Tạo bài chấm")
        expect(form).to_be_visible()
        expect(form.get_by_text("Mã đề 4 số · 4 đáp án", exact=True)).to_be_visible()
        pdf = form.get_by_role("link", name="Mở PDF phiếu gốc", exact=False).get_attribute("href")
        assert page.request.get(pdf).body().startswith(b"%PDF-")
        form.get_by_label("Tên bài chấm").fill("Hóa lớp 12")
        form.get_by_label("Lớp", exact=True).fill("12A1")
        form.get_by_role("switch", name="Dùng Phần III", exact=True).uncheck()
        expect(form.get_by_role("group", name="Phần III", exact=True)).to_be_hidden()
        shot("create")
        form.get_by_role("button", name="Tạo bài chấm", exact=True).click()
        editor = page.get_by_role("dialog", name="Đáp án", exact=True)
        expect(editor).to_be_visible()
        editor.get_by_role("button", name="0101", exact=True).click()
        editor.get_by_role("group", name="Phần I, câu 1", exact=True).get_by_role("button", name="B").click()
        editor.get_by_role("group", name="Câu 19, ý b", exact=True).get_by_role("button", name="S").click()
        editor.get_by_text("Nhập / xuất đáp án", exact=True).click()
        editor.get_by_role("button", name="Dán nhanh").click()
        paste = page.get_by_role("dialog", name="Dán nhanh đáp án")
        expect(paste).to_be_visible()
        page.keyboard.press("Escape")
        expect(paste).to_be_hidden()
        expect(editor).to_be_visible()
        editor.get_by_role("button", name="Sửa mã đề").click()
        editor.get_by_label("Các mã đề", exact=False).fill("0101, 0102")
        editor.get_by_label("Các mã đề", exact=False).press("Tab")
        editor.get_by_role("button", name="0102", exact=True).click()
        editor.get_by_role("button", name="Dán nhanh").click()
        paste.get_by_label("Nội dung").fill("1 C\n2 A")
        paste.get_by_role("button", name="Điền vào mã đang chọn").click()
        expect(paste).to_be_hidden()
        editor.get_by_text("Nhập / xuất đáp án", exact=True).click()
        editor.locator(".modal-body").evaluate("(body) => { body.scrollTop = 0; }")
        shot("answers")
        editor.get_by_role("button", name="Lưu đáp án", exact=True).click()
        expect(editor).to_be_hidden()
        shot("list")
        page.reload()
        page.get_by_role("button", name="Hóa lớp 12", exact=False).click()
        editor.get_by_role("button", name="0101", exact=True).click()
        expect(editor.get_by_role("group", name="Phần I, câu 1", exact=True).get_by_role("button", name="B")).to_have_attribute("aria-pressed", "true")
        expect(editor.get_by_role("group", name="Câu 19, ý b", exact=True).get_by_role("button", name="S")).to_have_attribute("aria-pressed", "true")
        editor.get_by_role("button", name="0102", exact=True).click()
        expect(editor.get_by_role("group", name="Phần I, câu 1", exact=True).get_by_role("button", name="C", exact=True)).to_have_attribute("aria-pressed", "true")
        page.keyboard.press("Escape")
        expect(editor).to_be_hidden()
        page.get_by_text("Thao tác", exact=True).click()
        page.get_by_role("button", name="Chấm bài", exact=True).click()
        expect(page.get_by_role("heading", name="Chấm bài", exact=True)).to_be_visible()
        assert not errors, errors
        print(f"{width}px: create / reference / edit / reload / scan navigation OK")
        page.close()
