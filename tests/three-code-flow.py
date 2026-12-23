"""Bài cũ mã 3 số: từ chối mã 4 số, lưu và mở lại mã có số 0 đầu."""
import re

from playwright.sync_api import expect, sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width in (390, 1280):
        page = browser.new_page(viewport={"width": width, "height": 900})
        page.goto("http://localhost:5218/#/exams")
        pane = page.locator(".kg-exams")
        expect(pane).to_be_visible()
        box = pane.bounding_box()
        assert box["width"] >= (330 if width == 390 else 700), box
        assert box["x"] + box["width"] <= width + 1, box
        # Old kinds are intentionally no longer offered for new exams. Seed a
        # saved record to exercise their supported edit/print compatibility.
        page.evaluate("""async () => {
            const {saveExam} = await import('/js/state.js');
            const {cloneSections} = await import('/js/grader.js');
            const {openExamEditor} = await import('/js/ui/exams.js');
            const exam = await saveExam({name:'Mã 007', sheetKind:'3part-3code', codes:['101'],
                sections:cloneSections('3part-3code'), keys:{'101':{part1:[],part2:[],part3:[]}}});
            openExamEditor(exam.id);
        }""")
        editor = page.get_by_role("dialog", name="Đáp án", exact=True)
        editor.get_by_text("Nhập / xuất đáp án", exact=True).click()
        editor.get_by_role("button", name="Sửa mã đề").click()
        codes = editor.get_by_label("Các mã đề")
        codes.fill("0101")
        editor.get_by_role("button", name="Lưu đáp án").click()
        expect(editor.get_by_text("Phiếu này cần mã đề đúng 3 chữ số", exact=False)).to_be_visible()
        codes.fill("007")
        codes.press("Tab")
        editor.get_by_role("button", name="007", exact=True).click()
        editor.get_by_role("group", name="Phần I, câu 1", exact=True).get_by_role("button", name="A", exact=True).click()
        editor.get_by_role("button", name="Lưu đáp án").click()
        expect(editor).not_to_be_visible()
        page.reload()
        page.get_by_role("button", name="Mã 007", exact=False).click()
        expect(editor.get_by_role("button", name="007", exact=True)).to_be_visible()
        page.keyboard.press("Escape")
        page.get_by_text("Thao tác", exact=True).click()
        page.get_by_role("button", name="Chỉnh phiếu", exact=True).click()
        adjust = page.get_by_role("dialog", name="Chỉnh và in phiếu tô")
        adjust.get_by_label("Dòng đầu phiếu").fill("Tiêu đề in thử")
        expect(adjust.locator("svg text").get_by_text("Tiêu đề in thử", exact=True)).to_be_visible()
        page.close()
        print(f"OK {width}px: bố cục, kiểm tra chiều dài mã và lưu 007")
