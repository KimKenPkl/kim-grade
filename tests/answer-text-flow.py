"""Offline Excel -> text -> preview -> confirmed import -> persist."""
import re

from playwright.sync_api import expect, sync_playwright


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for width in (390, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 900},
                                      permissions=['clipboard-read', 'clipboard-write'])
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto('http://localhost:5218/#/exams')
        page.evaluate('async () => { await navigator.serviceWorker.ready; }')
        page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=120000)
        context.set_offline(True)
        page.reload()
        xlsx = bytes(page.evaluate(r"""async () => {
            const {saveExam} = await import('/js/state.js');
            const {cloneSections} = await import('/js/grader.js');
            const {openExamEditor} = await import('/js/ui/exams.js');
            const {writeXlsx} = await import('/js/xlsx.js');
            const exam = await saveExam({name:'Kiểm mã chữ', sheetKind:'bgd-2025', central:true,
                sections:cloneSections('bgd-2025'), codes:['0101'],
                keys:{'0101':{part1:['C'],part2:[],part3:[]}}});
            openExamEditor(exam.id);
            return Array.from(writeXlsx([{name:'Đáp án',rows:[
                ['Câu\\Mã đề','0101','0102'], [1,'A|B','D'], [3,'*','B'],
                [41,'ĐSĐS','SĐSĐ'], [49,'1,5|1.50','-2'],
            ]}]));
        }"""))
        editor = page.get_by_role('dialog', name='Đáp án', exact=True)
        expect(editor.locator('.key-editor')).to_be_hidden()
        page.evaluate("""() => {
          window.cameraCalls = 0;
          navigator.mediaDevices.getUserMedia = async () => {
            window.cameraCalls++;
            throw new DOMException('Denied by test', 'NotAllowedError');
          };
        }""")
        editor.get_by_role('button', name='Thêm đáp án').click()
        page.get_by_role('dialog', name='Thêm đáp án').get_by_role('button', name='Quét QR đáp án').click()
        qr = page.get_by_role('dialog', name='QR đáp án', exact=True)
        expect(qr.get_by_role('status')).to_contain_text('cấp quyền camera')
        expect(qr.get_by_label('Chọn ảnh chứa mã QR')).to_be_visible()
        assert page.evaluate('window.cameraCalls') == 1
        qr.get_by_role('button', name='Đóng').click()
        editor.get_by_text('Nhập / xuất đáp án', exact=True).click()
        editor.get_by_role('button', name='Excel → Mã đáp án').click()
        exporter = page.get_by_role('dialog', name='Excel → Mã đáp án')
        exporter.get_by_label('Tệp Excel đáp án').set_input_files({
            'name': 'keys.xlsx', 'mimeType': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'buffer': xlsx,
        })
        expect(exporter.get_by_text('Mã 0102 — I: 2 · II: 1 · III: 1')).to_be_visible()
        export_field = exporter.get_by_label('Chuỗi để chia sẻ')
        code = export_field.input_value()
        exporter.get_by_role('button', name='Chép chuỗi').click()
        expect(exporter.get_by_text('Đã chép mã đáp án.')).to_be_visible()
        assert page.evaluate('navigator.clipboard.readText()') == code
        exporter.get_by_role('button', name='Đóng').click()
        expect(editor.get_by_role('button', name='0102', exact=True)).to_have_count(0)

        editor.get_by_role('button', name='Thêm đáp án').click()
        page.get_by_role('dialog', name='Thêm đáp án').get_by_role('button', name='Dán mã đáp án').click()
        importer = page.get_by_role('dialog', name='Dán mã đáp án')
        text = importer.get_by_label('Chuỗi đáp án')
        load = importer.get_by_role('button', name='Nạp đáp án')
        text.fill(code[:-1])
        expect(load).to_be_disabled()
        text.fill('KGKEY1:[["007",["A"],[],[]]]')
        expect(importer.get_by_text(re.compile('cần đúng 4 chữ số'))).to_be_visible()
        text.fill('KGKEY1:[["0101",["E"],[],[]]]')
        expect(load).to_be_disabled()
        text.fill(' \n' + code + '\n ')
        expect(importer.get_by_text(re.compile('0101 đã có đáp án'))).to_be_visible()
        page.once('dialog', lambda prompt: prompt.dismiss())
        load.click()
        expect(importer).to_be_visible()
        page.once('dialog', lambda prompt: prompt.accept())
        load.click()
        expect(importer).to_be_hidden()
        expect(editor.get_by_role('button', name='0102', exact=True)).to_be_visible()
        editor.get_by_role('button', name='Chép mã đáp án').click()
        single = page.get_by_role('dialog', name='Chép mã đáp án')
        expect(single.get_by_text('Mã 0101 — I: 2 · II: 1 · III: 1')).to_be_visible()
        expect(single.get_by_text(re.compile('Mã 0102'))).to_have_count(0)
        single.get_by_role('button', name='Đóng').click()
        editor.get_by_role('button', name='Lưu đáp án', exact=True).click()
        expect(editor).to_be_hidden()
        page.reload()
        record = page.evaluate("""async () => (await import('/js/state.js')).state.exams
            .find(e => e.name === 'Kiểm mã chữ')""")
        assert record['codes'] == ['0101', '0102']
        assert record['keys']['0101'] == {'part1': ['A|B', '', '*'], 'part2': ['ĐSĐS'], 'part3': ['1,5|1.50']}
        assert record['keys']['0102']['part1'] == ['D', '', 'B']
        assert not errors, errors
        print(f'{width}px offline: Excel → copy → validation → cancel/overwrite → persist OK')
        context.close()
    browser.close()
