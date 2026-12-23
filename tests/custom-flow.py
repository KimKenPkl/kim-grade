"""Compatibility for saved custom A–E sheets; new sheets are standardized.

Run with scripts/serve.mjs --port 5218. New-creation/gallery coverage is in
tnmaker-library-flow.py; layout validation remains covered by tests/run.mjs.
"""
from playwright.sync_api import expect, sync_playwright


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width, height in ((390, 844), (1280, 900)):
        page = browser.new_page(viewport={'width': width, 'height': height})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto('http://localhost:5218/#/dashboard')
        page.get_by_role('button', name='Tạo bài mới').click()
        page.get_by_role('button', name='Đổi', exact=True).click()
        picker = page.get_by_role('dialog', name='Chọn mẫu phiếu')
        expect(picker.get_by_role('tab', name='Tuỳ chỉnh', exact=True)).to_have_count(0)
        page.keyboard.press('Escape')
        page.evaluate("""async () => {
            const {saveExam} = await import('/js/state.js');
            const {cloneSections} = await import('/js/grader.js');
            const {openExamEditor} = await import('/js/ui/exams.js');
            const kind = 'tc-40-2-0-a5-m4';
            const record = await saveExam({name:'Ôn tập dài', sheetKind:kind, codes:['0101'],
                sections:cloneSections(kind), keys:{'0101':{part1:[],part2:[],part3:[]}}});
            openExamEditor(record.id);
        }""")
        editor = page.get_by_role('dialog', name='Đáp án', exact=True)
        editor.get_by_role('button', name='0101', exact=True).click()
        row = editor.get_by_role('group', name='Phần I, câu 40', exact=True)
        row.get_by_role('button', name='E', exact=True).click()
        expect(editor.get_by_role('group', name='Phần I, câu 41', exact=True)).to_have_count(0)
        editor.get_by_role('group', name='Câu 41, ý b', exact=True).get_by_role('button', name='S').click()
        assert editor.evaluate('(d) => d.scrollWidth - d.clientWidth') <= 1
        editor.get_by_role('button', name='Lưu đáp án', exact=True).click()
        expect(editor).to_be_hidden()
        page.reload()
        page.get_by_role('button', name='Ôn tập dài', exact=False).click()
        editor.get_by_role('button', name='0101', exact=True).click()
        expect(row.get_by_role('button', name='E', exact=True)).to_have_attribute('aria-pressed', 'true')
        kind = page.evaluate("""async () => (await import('/js/state.js')).state.exams
            .find(e=>e.name==='Ôn tập dài').sheetKind""")
        assert kind == 'tc-40-2-0-a5-m4', kind
        page.keyboard.press('Escape')
        page.evaluate("""async () => (await import('/js/ui/templates.js')).openSheetCustomizer(
            {name:'Ôn tập dài', sheetKind:'tc-40-2-0-a5-m4'})""")
        adjust = page.get_by_role('dialog', name='Chỉnh và in phiếu tô')
        expect(adjust.locator('.tpl-thumb svg')).to_be_visible()
        expect(adjust.get_by_text('Phiếu KIM cũ:', exact=False)).to_be_visible()
        assert not errors, errors
        print(f'{width}px: saved custom A–E / edit / save / reopen / legacy print compatibility OK')
        page.close()
    browser.close()
