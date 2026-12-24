"""The hint must not displace answer buttons on narrow or wide screens."""
from playwright.sync_api import expect, sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for width in (320, 390, 1280):
        for kind in ('bgd-2025', 'mc-20-5'):
            page = browser.new_page(viewport={'width': width, 'height': 900})
            page.goto('http://localhost:5218/#/exams')
            page.evaluate("""async (kind) => {
                const {saveExam} = await import('/js/state.js');
                const {cloneSections} = await import('/js/grader.js');
                const {openExamEditor} = await import('/js/ui/exams.js');
                const exam = await saveExam({name:'Layout test', sheetKind:kind,
                    central:false, sections:cloneSections(kind), codes:['0101']});
                openExamEditor(exam.id);
            }""", kind)
            page.get_by_role('button', name='Thêm đáp án', exact=True).click()
            page.get_by_role('button', name='Nhập bằng tay', exact=True).click()
            group = page.locator('.kg-answer-row-multi .kg-choices').first
            cue = page.locator('.kg-answer-cue').first
            group.scroll_into_view_if_needed()
            layout = """group => [...group.children].map(b => {
                const r = b.getBoundingClientRect(), row = group.parentElement.getBoundingClientRect();
                return [r.x-row.x, r.y-row.y, r.width, r.height];
            })"""
            baseline = group.evaluate(layout)
            for answer, hint in [('A', ''), ('C', 'Chấp nhận A, C'), ('D', 'Chấp nhận A, C, D')]:
                button = group.get_by_role('button', name=answer, exact=True)
                button.click()
                expect(button).to_have_attribute('aria-pressed', 'true')
                expect(cue).to_have_text(hint)
                assert group.evaluate(layout) == baseline, (width, kind, answer)
            assert all(abs(w - h) < 1 for _, _, w, h in baseline)
            assert cue.bounding_box()['x'] < group.bounding_box()['x']
            print(f'{width}px {kind}: stable answer positions with 1, 2 and 3 choices')
            page.close()
    browser.close()
