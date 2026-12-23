"""Open a student's saved results after the PWA goes offline."""
from playwright.sync_api import expect, sync_playwright


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    page.goto("http://localhost:5218/#/students")
    expect(page.get_by_role("heading", name="Học sinh", exact=True)).to_be_visible()
    page.evaluate("""async () => {
        const st = await import('/js/state.js');
        const { gradeResult, cloneSections } = await import('/js/grader.js');
        await st.saveStudent({ sbd: '00000123', name: 'Học sinh kiểm thử', className: '12A1' });
        for (let i = 1; i <= 2; i++) {
            const sections = cloneSections('3part');
            const exam = await st.saveExam({
                name: `Bài kiểm thử ${i}`, subject: 'Hóa học', sheetKind: '3part', sections,
                keys: { '0101': { part1: ['A'], part2: [], part3: [] } },
            });
            const answers = { part1: ['B'], part2: [], part3: [] };
            const { score, max, detail } = gradeResult(exam, '0101', answers);
            await st.upsertResult({ examId: exam.id, code: '0101', sbd: '00000123', score, max, detail, answers });
        }
        await navigator.serviceWorker.ready;
    }""")
    page.wait_for_function("navigator.serviceWorker.controller !== null")
    context.set_offline(True)
    page.reload()
    page.get_by_role("button", name="Hồ sơ học tập của Học sinh kiểm thử").click()
    dialog = page.get_by_role("dialog", name="Hồ sơ học sinh")
    expect(dialog.get_by_text("Bài kiểm thử 1", exact=True).first).to_be_visible()
    expect(dialog.get_by_text("Bài kiểm thử 2", exact=True).first).to_be_visible()
    expect(dialog.get_by_role("heading", name="Lỗi lặp lại có bằng chứng")).to_be_visible()
    expect(dialog.get_by_text("Phần I · Câu 1", exact=True)).to_be_visible()
    browser.close()
    print("OK: hồ sơ học sinh đọc bài đã chấm và bằng chứng lỗi khi offline")
