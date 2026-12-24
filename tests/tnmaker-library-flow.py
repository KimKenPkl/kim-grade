"""Standardized TNMaker artwork, print/download/offline and legacy regression.

Run with scripts/serve.mjs --port 5218. Outputs go outside the repository.
"""
import json
import os
import re
from pathlib import Path

import fitz
from playwright.sync_api import expect, sync_playwright

OUT = Path(os.environ.get('KIM_GRADE_SCREENSHOTS', str(
    Path.home() / 'AppData/Local/Temp/opencode/tnmaker-library-evidence')))
OUT.mkdir(parents=True, exist_ok=True)


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width, height in ((390, 844), (1280, 900)):
            context = browser.new_context(viewport={'width': width, 'height': height},
                                          color_scheme='dark' if width == 390 else 'light',
                                          service_workers='block')
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto('http://localhost:5218/#/dashboard')
            page.get_by_role('button', name='Mẫu phiếu', exact=True).click()
            gallery = page.get_by_role('dialog', name='Mẫu phiếu', exact=True)
            expect(gallery.locator('[data-template]')).to_have_count(32)
            expect(gallery.locator('.tpl-thumb svg')).to_have_count(0)
            expect(gallery.get_by_role('button', name='In bản KIM Grade')).to_have_count(0)
            catalog = page.evaluate("""async () => (await import('/js/tnmaker-catalog.js')).TNMAKER_CATALOG""")
            supported = page.evaluate("""async () => {
                const {STANDARD_SHEET_KINDS} = await import('/js/layout.js');
                return Object.keys(STANDARD_SHEET_KINDS);
            }""")
            assert len(catalog) == 32 and len(supported) >= 9
            for template in catalog:
                card = gallery.locator(f'[data-template="{template["id"]}"]')
                expect(card.locator('img')).to_have_attribute('src', template['preview'])
                expect(card.get_by_role('button', name='Tạo kỳ thi', exact=True)).to_have_count(
                    int(template['kind'] in supported))
            page.screenshot(path=str(OUT / f'library-{width}.png'))
            assert gallery.evaluate('(d) => d.scrollWidth - d.clientWidth') <= 1

            # Filter must actually hide cards despite .tpl-card's display:flex.
            group = catalog[0]['group']
            gallery.get_by_label('Nhóm mẫu TNMaker').select_option(group)
            expect(gallery.locator('.tpl-card:visible')).to_have_count(
                sum(t['group'] == group for t in catalog))
            gallery.get_by_label('Nhóm mẫu TNMaker').select_option('')
            card = gallery.locator('[data-template="QM_2025_4MD"]')
            card.get_by_role('button', name='Xem / in mẫu TNMaker', exact=True).click()
            printing = page.get_by_role('dialog', name='In mẫu gốc TNMaker', exact=True)
            button = printing.get_by_role('button', name='In đúng mẫu TNMaker', exact=True)
            expect(button).to_be_enabled(timeout=20000)
            printing.get_by_label('Số bản in (1–20)').fill('2')
            # Capture exactly the popup HTML used for printing, then print it to
            # a lab PDF with CSS page size honored (does not operate a printer).
            page.evaluate("""() => {
                window.__printHtml = '';
                window.__openBeforeTest = window.open;
                window.open = () => ({document:{open(){},write(s){window.__printHtml += s},close(){}}});
            }""")
            button.click()
            html = page.evaluate('window.__printHtml')
            page.evaluate('window.open = window.__openBeforeTest')
            assert html.count('<section class="page">') == 2
            source = page.request.get('http://localhost:5218/assets/tnmaker/QM_2025_4MD.svg').text()
            assert html.count('<path ') == source.count('<path ') * 2
            paper = context.new_page()
            paper.add_init_script('window.print = () => {}')
            # Avoid the native print dialog in the captured HTML.
            paper.set_content(re.sub(r'<script>.*?</script>', '', html, flags=re.S))
            pdf = paper.pdf(prefer_css_page_size=True, print_background=True)
            (OUT / f'print-QM-two-copies-{width}.pdf').write_bytes(pdf)
            with fitz.open(stream=pdf, filetype='pdf') as document:
                assert len(document) == 2, len(document)
                assert abs(document[0].rect.width - 595) < 1
                assert abs(document[0].rect.height - 842) < 1
            paper.close()
            printing.screenshot(path=str(OUT / f'print-modal-{width}.png'))
            assert printing.evaluate('(d) => d.scrollWidth - d.clientWidth') <= 1
            with page.expect_download() as download_event:
                printing.get_by_role('button', name='Tải PDF từ vector gốc', exact=True).click()
            download = download_event.value
            assert download.suggested_filename == 'QM_2025_4MD.pdf'
            with fitz.open(download.path()) as document:
                assert len(document) == 1
            page.keyboard.press('Escape')
            expect(printing).to_be_hidden()

            # KIM layouts with an OMR reader can also create exams.
            page.get_by_role('button', name='Tạo bài mới').click()
            page.get_by_role('button', name='Đổi', exact=True).click()
            kim_picker = page.get_by_role('dialog', name='Chọn mẫu phiếu', exact=True)
            kim_picker.get_by_role('tab', name='QM', exact=True).click()
            kim_picker.locator('[data-kind="3part"]').click()
            kim = page.get_by_role('dialog', name='Tạo bài chấm', exact=True)
            expect(kim.get_by_label('Số câu Phần II', exact=True)).to_have_value('4')
            kim.get_by_label('Tên bài chấm').fill('Mẫu KIM 3 phần')
            kim.get_by_role('button', name='Tạo bài chấm', exact=True).click()
            expect(page.get_by_role('dialog', name='Đáp án', exact=True)).to_be_visible()
            assert page.evaluate("""async () => (await import('/js/state.js')).state.exams
                .find(e => e.name === 'Mẫu KIM 3 phần').sheetKind""") == '3part'
            page.keyboard.press('Escape')

            # Fewer active questions must not
            # create or redraw another sheet.
            page.get_by_role('button', name='Tạo bài mới').click()
            page.get_by_role('button', name='Đổi', exact=True).click()
            picker = page.get_by_role('dialog', name='Chọn mẫu phiếu', exact=True)
            expect(picker.get_by_role('tab', name='Tuỳ chỉnh', exact=True)).to_have_count(0)
            picker.get_by_role('tab', name='QM', exact=True).click()
            picker.locator('[data-kind="tnm-qm-2025"]').click()
            setup = page.get_by_role('dialog', name='Tạo bài chấm', exact=True)
            expect(setup.locator('.kg-sample-thumb img')).to_have_attribute('src', './assets/tnmaker/QM_2025_4MD.png')
            setup.get_by_label('Tên bài chấm').fill('Mẫu chuẩn dùng ít câu')
            setup.get_by_label('Số câu Phần I', exact=True).fill('18')
            setup.get_by_label('Số câu Phần II', exact=True).fill('4')
            setup.get_by_label('Số câu Phần III', exact=True).fill('6')
            setup.get_by_role('button', name='Tạo bài chấm', exact=True).click()
            editor = page.get_by_role('dialog', name='Đáp án', exact=True)
            expect(editor).to_be_visible()
            saved = page.evaluate("""async () => {
                const {state} = await import('/js/state.js');
                return state.exams.find(e => e.name === 'Mẫu chuẩn dùng ít câu');
            }""")
            assert saved['sheetKind'] == 'tnm-qm-2025'
            assert [saved['sections'][s]['count'] for s in ('part1', 'part2', 'part3')] == [18, 4, 6]
            page.keyboard.press('Escape')

            page.get_by_role('button', name='Tạo bài mới').click()
            page.get_by_role('button', name='Đổi', exact=True).click()
            picker.get_by_role('tab', name='QM', exact=True).click()
            picker.get_by_role('button', name='3 số', exact=True).click()
            picker.locator('[data-kind="tnm-tn-2025-3md"]').click()
            expect(setup.locator('.kg-sample-thumb img')).to_have_attribute('src', './assets/tnmaker/TN_2025_3MD.png')
            setup.get_by_label('Tên bài chấm').fill('TNMaker 3 số')
            for part, count in zip(('I', 'II', 'III'), ('12', '4', '6')):
                setup.get_by_label(f'Số câu Phần {part}', exact=True).fill(count)
            setup.get_by_role('button', name='Tạo bài chấm', exact=True).click()
            expect(editor).to_be_visible()
            editor.get_by_role('button', name='Thêm đáp án', exact=True).click()
            page.get_by_role('dialog', name='Thêm đáp án').get_by_role('button', name='Dán mã đáp án').click()
            importer = page.get_by_role('dialog', name='Dán mã đáp án', exact=True)
            importer.get_by_label('Chuỗi đáp án').fill('KGKEY1:[["007",["A"],["ĐSĐS"],["-1"]]]')
            importer.get_by_role('button', name='Nạp đáp án').click()
            expect(importer).to_be_hidden()
            editor.get_by_role('button', name='Lưu đáp án', exact=True).click()
            expect(editor).to_be_hidden()
            record = page.evaluate("""async () => (await import('/js/state.js')).state.exams
                .find(e => e.name === 'TNMaker 3 số')""")
            assert record['sheetKind'] == 'tnm-tn-2025-3md'
            assert record['keys']['007']['part3'][0] == '-1'
            assert [record['sections'][s]['count'] for s in ('part1', 'part2', 'part3')] == [12, 4, 6]

            # Saved custom kinds stay fully editable; no silent migration.
            legacy_id = page.evaluate("""async () => {
                const {saveExam} = await import('/js/state.js');
                const {cloneSections} = await import('/js/grader.js');
                const kind = 'tc-40-2-0-a5-m3';
                return (await saveExam({name:'Bài cũ', sheetKind:kind, codes:['007'],
                  sections:cloneSections(kind), keys:{'007':{part1:['E'],part2:['ĐSSĐ'],part3:[]}}})).id;
            }""")
            page.evaluate("""async id => (await import('/js/ui/exams.js')).openExamEditor(id)""", legacy_id)
            legacy = page.get_by_role('dialog', name='Đáp án', exact=True)
            legacy.get_by_role('button', name='007', exact=True).click()
            expect(legacy.get_by_role('group', name='Phần I, câu 1', exact=True).get_by_role('button', name='E', exact=True)).to_have_attribute('aria-pressed', 'true')
            legacy.get_by_role('button', name='Lưu đáp án', exact=True).click()
            expect(legacy).to_be_hidden()
            assert page.evaluate("""async id => (await import('/js/state.js')).state.exams.find(e=>e.id===id).sheetKind""", legacy_id) == 'tc-40-2-0-a5-m3'
            assert not errors, errors
            print(f'{width}px: catalog / filter / original print+PDF / standardized creation / legacy OK')
            context.close()

        # Fresh SW install must cache every artwork asset, not only images seen
        # in the gallery. Then choose a never-opened form with the network off.
        context = browser.new_context(service_workers='allow')
        page = context.new_page()
        page.goto('http://localhost:5218/')
        page.evaluate('async () => { await navigator.serviceWorker.ready; }')
        page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=120000)
        coverage = page.evaluate("""async () => {
            const {TNMAKER_CATALOG} = await import('/js/tnmaker-catalog.js');
            const files = TNMAKER_CATALOG.flatMap(t=>[t.svg,t.pdf,t.preview]);
            return Promise.all(files.map(async path => [path, !!(await caches.match(new URL(path,location.href)))]));
        }""")
        assert len(coverage) == 96 and all(cached for _, cached in coverage), coverage
        context.set_offline(True)
        page.reload()
        page.get_by_role('button', name='Mẫu phiếu', exact=True).click()
        page.locator('[data-template="HSG_PhuTho_4MD"]').get_by_role('button', name='Xem / in mẫu TNMaker', exact=True).click()
        printing = page.get_by_role('dialog', name='In mẫu gốc TNMaker', exact=True)
        expect(printing.get_by_role('button', name='In đúng mẫu TNMaker', exact=True)).to_be_enabled(timeout=20000)
        with page.expect_download() as event:
            printing.get_by_role('button', name='Tải PDF từ vector gốc', exact=True).click()
        assert event.value.suggested_filename == 'HSG_PhuTho_4MD.pdf'
        print('Offline: fresh installation cached 96/96 artwork files; unopened form print/PDF works')
        context.close()
        browser.close()


if __name__ == '__main__':
    main()
