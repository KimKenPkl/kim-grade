"""Phiếu tuỳ chỉnh: chọn số câu, nhập đáp án, lưu, mở lại. Cần scripts/serve.mjs --port 5218."""

import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


out = os.environ.get("KIM_GRADE_SCREENSHOTS")

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width, height in ((390, 844), (1280, 900)):
        page = browser.new_page(
            viewport={"width": width, "height": height},
            color_scheme="dark" if width == 390 else "light",
        )
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def shot(name):
            if out:
                page.screenshot(path=str(Path(out) / f"{name}-{width}.png"))

        page.goto("http://localhost:5218/#/dashboard")
        page.get_by_role("button", name="Tạo bài mới").click()
        picker = page.get_by_role("dialog", name="Chọn mẫu phiếu")
        picker.get_by_role("tab", name="Tuỳ chỉnh", exact=True).click()
        use = picker.get_by_role("button", name="Dùng phiếu này", exact=True)
        expect(use).to_be_enabled()
        expect(picker.locator(".kg-custom-prev svg")).to_be_visible()
        shot("custom-pick")

        # Quá sức chứa hoặc không có câu nào: báo lỗi và khoá nút.
        first = picker.get_by_label("Số câu Phần I", exact=True)
        for bad in ("999", "2.5"):
            first.fill(bad)
            expect(use).to_be_disabled()
            expect(picker.get_by_role("alert")).not_to_be_empty()
        for part in ("I", "II", "III"):
            picker.get_by_label(f"Số câu Phần {part}", exact=True).fill("0")
        expect(use).to_be_disabled()

        first.fill("40")
        picker.get_by_label("Số câu Phần II", exact=True).fill("2")
        picker.get_by_role("button", name="A–E", exact=True).click()
        expect(picker.get_by_label("Số câu Phần I", exact=True)).to_have_value("40")
        expect(use).to_be_enabled()
        use.click()

        form = page.get_by_role("dialog", name="Tạo bài chấm")
        expect(form).to_be_visible()
        shot("custom-setup")
        form.get_by_label("Tên bài chấm").fill("Ôn tập dài")
        form.get_by_role("button", name="Tạo bài chấm", exact=True).click()

        editor = page.get_by_role("dialog", name="Đáp án", exact=True)
        row = editor.get_by_role("group", name="Phần I, câu 40", exact=True)
        row.get_by_role("button", name="E", exact=True).click()
        expect(editor.get_by_role("group", name="Phần I, câu 41", exact=True)).to_have_count(0)
        editor.get_by_role("group", name="Câu 41, ý b", exact=True).get_by_role("button", name="S").click()
        editor.locator(".modal-body").evaluate("(body) => { body.scrollTop = 0; }")
        shot("custom-answers")
        overflow = editor.evaluate("(d) => d.scrollWidth - d.clientWidth")
        assert overflow <= 1, f"tràn ngang {overflow}px"
        editor.get_by_role("button", name="Lưu đáp án", exact=True).click()
        expect(editor).to_be_hidden()

        page.reload()
        page.get_by_role("button", name="Ôn tập dài", exact=False).click()
        expect(row.get_by_role("button", name="E", exact=True)).to_have_attribute("aria-pressed", "true")
        kind = page.evaluate(
            """async () => { const { state } = await import('./js/state.js');
            return state.exams.find((e) => e.name === 'Ôn tập dài').sheetKind; }"""
        )
        assert re.fullmatch(r"tc-40-2-0-a5-m[34]", kind), kind
        page.keyboard.press("Escape")
        page.goto("http://localhost:5218/#/dashboard")
        page.get_by_role("button", name="Mẫu phiếu", exact=True).click()
        gallery = page.get_by_role("dialog", name="Mẫu phiếu", exact=True)
        originals = gallery.get_by_role("link", name="Mở mẫu gốc TNMaker:")
        expect(originals).to_have_count(8)
        urls = set(originals.evaluate_all("(links) => links.map((link) => link.href)"))
        assert urls == {
            f"https://sua-phieu.tnmaker.net/?mau={source}" for source in (
                "QM_2025_4MD", "QM_2025_40_16_12", "UNT_40_8_6", "UNT_30_8_10",
                "TN_20_4MD_5DA", "TN_40_4MD_5DA", "TN_60_4MD_5DA", "TN_100_4MD_5DA",
            )
        }, urls
        expect(gallery.get_by_role("button", name="In bản KIM Grade")).to_have_count(8)
        gallery.get_by_role(
            "button", name="Chọn số câu", exact=True
        ).click()
        expect(picker.get_by_role("tab", name="Tuỳ chỉnh", exact=True)).to_have_attribute("aria-selected", "true")
        picker.get_by_role("tab", name="QM", exact=True).click()
        picker.locator('[data-kind="tnm-qm-2025"]').click()
        expect(form.get_by_role("link", name="Xem mẫu gốc TNMaker")).to_have_attribute(
            "href", "https://sua-phieu.tnmaker.net/?mau=QM_2025_4MD"
        )
        assert not errors, errors
        print(f"{width}px: custom sheet pick / validate / answer E / save / reopen OK")
        page.close()
    browser.close()
