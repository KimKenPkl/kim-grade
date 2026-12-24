"""Luồng nhập QR đáp án nhiều mã đề; TNMAKER_QR_TYPE=7 để thử TNMaker 2025."""
import base64
import json
import os
import re

from playwright.sync_api import expect, sync_playwright


def tnmaker_png(page, payload):
    uri = page.evaluate("""async (text) => {
      const mod = await import('./js/vendor/qrcode.js');
      const qrcode = mod.default;
      qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
      const qr = qrcode(0, 'M');
      qr.addData(text, 'Byte');
      qr.make();
      const n = qr.getModuleCount(), scale = 6, quiet = 4;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = (n + quiet * 2) * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#000';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
      }
      return canvas.toDataURL('image/png');
    }""", payload)
    return {"name": "tnmaker-qr.png", "mimeType": "image/png",
            "buffer": base64.b64decode(uri.split(",", 1)[1])}


payload = json.dumps({
    "success": True, "type": int(os.environ.get("TNMAKER_QR_TYPE", "6")),
    "101": "ABCD?A#ĐĐSĐ_SĐĐĐ#485_1.02",
    "102": "?BCDA#SĐĐS#-1.5",
}, ensure_ascii=False, separators=(",", ":"))

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("http://localhost:5218/#/exams")
    expect(page.locator(".kg-exams")).to_be_visible()
    # Three-digit legacy exams retain QR interoperability, without offering
    # their invented artwork as a new standardized sheet.
    page.evaluate("""async () => {
        const {saveExam} = await import('/js/state.js');
        const {cloneSections} = await import('/js/grader.js');
        const {openExamEditor} = await import('/js/ui/exams.js');
        const exam = await saveExam({name:'TN thử', sheetKind:'3part-3code', codes:['101'],
            sections:cloneSections('3part-3code'), keys:{'101':{part1:[],part2:[],part3:[]}}});
        openExamEditor(exam.id);
    }""")
    editor = page.get_by_role("dialog", name="Đáp án", exact=True)
    expect(editor).to_be_visible()
    editor.get_by_text("Nhập / xuất đáp án", exact=True).click()
    editor.get_by_role("button", name="QR đáp án").click()
    qr = page.get_by_role("dialog", name="QR đáp án")
    expect(qr.get_by_text("QR đáp án TNMaker", exact=False)).to_be_visible()
    qr.get_by_label("Chọn ảnh chứa mã QR").set_input_files(tnmaker_png(page, payload))
    expect(qr).not_to_be_visible()
    expect(editor.get_by_text(re.compile("Đã nhập 2 mã đề từ QR TNMaker: 101, 102"))).to_be_visible()
    expect(editor.locator(".code-tab")).to_have_count(2)

    editor.get_by_role("button", name="101", exact=True).click()
    first = editor.get_by_role("group", name="Phần I, câu 1", exact=True)
    expect(first.get_by_role("button", name="A", exact=True)).to_have_attribute("aria-pressed", "true")
    blank = editor.get_by_role("group", name="Phần I, câu 5", exact=True)
    expect(blank.get_by_role("button", name="A", exact=True)).to_have_attribute("aria-pressed", "false")
    sixth = editor.get_by_role("group", name="Phần I, câu 6", exact=True)
    expect(sixth.get_by_role("button", name="A", exact=True)).to_have_attribute("aria-pressed", "true")
    tf_a = editor.get_by_role("group", name="Câu 19, ý a", exact=True)
    expect(tf_a.get_by_role("button", name="Đ", exact=True)).to_have_attribute("aria-pressed", "true")
    tf_c = editor.get_by_role("group", name="Câu 19, ý c", exact=True)
    expect(tf_c.get_by_role("button", name="S", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(editor.get_by_label("Phần III, câu 23")).to_have_value("485")
    expect(editor.get_by_label("Phần III, câu 24")).to_have_value("1,02")

    editor.locator(".code-tab", has_text="102").click()
    s_blank = editor.get_by_role("group", name="Phần I, câu 1", exact=True)
    expect(s_blank.get_by_role("button", name="A", exact=True)).to_have_attribute("aria-pressed", "false")
    second = editor.get_by_role("group", name="Phần I, câu 2", exact=True)
    expect(second.get_by_role("button", name="B", exact=True)).to_have_attribute("aria-pressed", "true")
    tf2_a = editor.get_by_role("group", name="Câu 19, ý a", exact=True)
    expect(tf2_a.get_by_role("button", name="S", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(editor.get_by_label("Phần III, câu 23")).to_have_value("-1,5")

    editor.get_by_role("button", name="Lưu đáp án").click()
    expect(editor).not_to_be_visible()
    record = page.evaluate("""async () => {
      const { state } = await import('./js/state.js');
      return state.exams.find(e => e.name === 'TN thử');
    }""")
    assert record["codes"] == ["101", "102"], record
    assert record["keys"]["101"]["part1"][:6] == ["A", "B", "C", "D", "", "A"], record["keys"]["101"]
    assert record["keys"]["101"]["part2"][:2] == ["ĐĐSĐ", "SĐĐĐ"], record["keys"]["101"]
    assert record["keys"]["101"]["part3"][:2] == ["485", "1,02"], record["keys"]["101"]
    assert record["keys"]["102"]["part1"][:5] == ["", "B", "C", "D", "A"], record["keys"]["102"]
    assert record["keys"]["102"]["part2"][:1] == ["SĐĐS"], record["keys"]["102"]
    assert record["keys"]["102"]["part3"][:1] == ["-1,5"], record["keys"]["102"]
    assert not errors, errors
    browser.close()
print("OK: nhập QR đáp án TNMaker nhiều mã đề, lưu đáp án đúng")
