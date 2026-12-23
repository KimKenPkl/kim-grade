"""Luồng QR từ PNG thật: tạo đáp án và bài làm, nhập lại, chấm, lưu."""
import base64
import re

from playwright.sync_api import expect, sync_playwright


def png(dialog):
    dialog.get_by_role("button", name="Tạo mã QR").click()
    uri = dialog.get_by_role("link", name="Tải PNG").get_attribute("href")
    return {"name": "qr.png", "mimeType": "image/png", "buffer": base64.b64decode(uri.split(",", 1)[1])}


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("http://localhost:5218/#/exams")
    expect(page.locator(".kg-exams")).to_be_visible()
    page.get_by_role("button", name="Tạo bài mới").click()
    page.get_by_role("button", name="Đổi", exact=True).click()
    picker = page.get_by_role("dialog", name="Chọn mẫu phiếu")
    picker.get_by_role("button", name=re.compile("^BGDĐT 2025")).click()
    create = page.get_by_role("dialog", name="Tạo bài chấm")
    create.get_by_label("Tên bài chấm").fill("QR thử")
    create.get_by_role("button", name="Tạo bài chấm", exact=True).click()
    editor = page.get_by_role("dialog", name="Đáp án", exact=True)
    editor.get_by_role("button", name="0101", exact=True).click()
    first = editor.get_by_role("group", name="Phần I, câu 1", exact=True)
    first.get_by_role("button", name="A", exact=True).click()
    first.get_by_role("button", name="B", exact=True).click()
    second = editor.get_by_role("group", name="Phần I, câu 2", exact=True)
    second.get_by_role("button", name="Sai đề, cho đủ điểm").click()
    editor.get_by_text("Nhập / xuất đáp án", exact=True).click()
    editor.get_by_role("button", name="QR đáp án").click()
    qr = page.get_by_role("dialog", name="QR đáp án")
    key_file = png(qr)
    qr.get_by_role("button", name="Đóng").click()
    first.get_by_role("button", name="A", exact=True).click()
    page.on("dialog", lambda dialog: dialog.accept())
    editor.get_by_role("button", name="QR đáp án").click()
    qr.get_by_label("Chọn ảnh chứa mã QR").set_input_files(key_file)
    expect(qr).to_be_hidden()
    editor.get_by_role("button", name="0101", exact=True).click()
    expect(qr).not_to_be_visible()
    expect(first.get_by_role("button", name="A", exact=True)).to_have_attribute("aria-pressed", "true")
    editor.get_by_role("button", name="Lưu đáp án").click()
    expect(editor).not_to_be_visible()

    page.goto("http://localhost:5218/#/scan")
    page.get_by_role("button", name="Nhập tay").click()
    manual = page.get_by_role("dialog", name="Nhập bài thủ công")
    manual.get_by_label("Số báo danh").fill("00001001")
    manual.get_by_label("Mã đề").fill("0101")
    manual.get_by_role("button", name="Câu 1 chọn A", exact=True).click()
    manual.get_by_role("button", name="Câu 1 chọn B", exact=True).click()
    expect(manual.get_by_role("button", name="Câu 1 chọn A", exact=True)).to_have_attribute("aria-pressed", "true")
    manual.get_by_role("button", name="Tạo QR bài làm").click()
    submission_qr = page.get_by_role("dialog", name="QR bài làm", exact=True)
    student_file = png(submission_qr)
    submission_qr.get_by_role("button", name="Đóng").click()
    manual.get_by_role("button", name="Bỏ qua").click()
    page.get_by_role("button", name="Chấm từ QR").click()
    page.get_by_role("dialog", name="Quét QR bài làm").get_by_label("Chọn ảnh chứa mã QR").set_input_files(student_file)
    review = page.get_by_role("dialog", name="Soát bài làm từ QR")
    expect(review.get_by_label("Số báo danh")).to_have_value("00001001")
    expect(review.get_by_role("button", name="Câu 1 chọn B", exact=True)).to_have_attribute("aria-pressed", "true")
    review.get_by_role("button", name="Lưu & bài tiếp").click()
    expect(page.get_by_text(re.compile(r"Đã lưu SBD 00001001 · 0,5 điểm"))).to_be_visible()
    page.goto("http://localhost:5218/#/exams")
    page.get_by_role("button", name=re.compile("QR thử")).click()
    editor = page.get_by_role("dialog", name="Đáp án", exact=True)
    editor.get_by_role("button", name="0101", exact=True).click()
    editor.get_by_role("group", name="Phần I, câu 3", exact=True).get_by_role("button", name="Sai đề, cho đủ điểm").click()
    editor.get_by_role("button", name="Lưu đáp án").click()
    expect(editor).not_to_be_visible()
    record = page.evaluate("""async () => {
      const { state } = await import('./js/state.js');
      return state.results.find(r => r.sbd === '00001001');
    }""")
    assert record["score"] == .75 and record["source"] == "qr", record
    page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    page.wait_for_function("Boolean(navigator.serviceWorker.controller)")
    page.context.set_offline(True)
    page.reload()
    page.get_by_role("button", name=re.compile("QR thử")).click()
    editor.get_by_text("Nhập / xuất đáp án", exact=True).click()
    editor.get_by_role("button", name="QR đáp án").click()
    assert png(page.get_by_role("dialog", name="QR đáp án"))["buffer"].startswith(b"\x89PNG")
    assert not errors, errors
    browser.close()
print("OK: tạo QR, nhập lại từ PNG, chấm và lưu bài")
