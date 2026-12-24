"""Export one exam, preserve local data and refuse a full restore."""
import json
import zipfile
import fitz

from playwright.sync_api import expect, sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for width in (390, 1280):
        page = browser.new_page(viewport={'width': width, 'height': 850}, service_workers='block')
        page.goto('http://localhost:5218/')
        page.evaluate("""async () => {
            const {saveExam, upsertResult, setActiveExam} = await import('/js/state.js');
            const {cloneSections} = await import('/js/grader.js');
            const canvas = document.createElement('canvas');
            canvas.width = 32; canvas.height = 48;
            const img = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'));
            for (const name of ['Không xuất', 'Vault thử']) {
                const ex = await saveExam({name, sheetKind:'bgd-2025', sections:cloneSections('bgd-2025'),
                    keys:{}, codes:['0101']});
                await upsertResult({examId:ex.id,sbd:'00123',code:'0101',score:3,max:10,
                    answers:{part1:[],part2:[],part3:[]}},
                    {scanPhoto:{examId:ex.id,sbd:'00123',blob:img,w:32,h:48}});
                await setActiveExam(ex.id);
            }
        }""")
        page.goto('http://localhost:5218/#/results')
        with page.expect_download() as event:
            page.get_by_role('button', name='Lưu vào KIM Vault').click()
        download = event.value
        assert download.suggested_filename.startswith('kim-vault-')
        with zipfile.ZipFile(download.path()) as archive:
            assert archive.testzip() is None
            assert 'data.json' not in archive.namelist()
            data = json.loads(archive.read('vault-data.json'))
            assert [e['name'] for e in data['exams']] == ['Vault thử']
            assert len(data['results']) == len(data['photos']) == 1
            assert data['students'] == []
            assert archive.read(data['photos'][0]['file']).startswith(b'\xff\xd8')
            with fitz.open(stream=archive.read('phieu-da-cham.pdf'), filetype='pdf') as pdf:
                assert len(pdf) == 1
                assert len(pdf[0].get_images()) == 1
                assert pdf[0].get_pixmap().width == 595
            workbook = archive.read('bang-diem.xlsx')
        assert workbook.startswith(b'PK')
        expect(page.get_by_text('chưa sao lưu online', exact=False)).to_be_visible()
        refused = page.evaluate("""async (bytes) => {
            const {importBackup} = await import('/js/backup.js');
            const {state} = await import('/js/state.js');
            try { await importBackup(new Blob([new Uint8Array(bytes)])); }
            catch (e) { return e.message.includes('Không thể dùng để ghi đè') && state.exams.length === 2; }
            return false;
        }""", list(download.path().read_bytes()))
        assert refused
        corrupted = bytearray(download.path().read_bytes())
        with zipfile.ZipFile(download.path()) as archive:
            jpeg = archive.read(data['photos'][0]['file'])
        offset = corrupted.index(jpeg)
        corrupted[offset + len(jpeg) - 1] ^= 1
        assert page.evaluate("""async (bytes) => {
            const {importExamArchive} = await import('/js/backup.js');
            const {state} = await import('/js/state.js');
            try { await importExamArchive(new Blob([new Uint8Array(bytes)])); }
            catch (e) { return e.message.includes('Ảnh trong gói KIM Vault') && state.exams.length === 2; }
            return false;
        }""", list(corrupted))
        page.goto('http://localhost:5218/#/backup')
        page.get_by_label('Chọn gói KIM Vault').set_input_files(download.path())
        expect(page.get_by_text('Đã khôi phục kỳ thi riêng', exact=False)).to_be_visible()
        page.reload()
        assert page.evaluate("""async () => {
            const {state, getPhoto} = await import('/js/state.js');
            const restored = state.exams.find(e => e.name === 'Vault thử (khôi phục)');
            const row = state.results.find(r => r.examId === restored?.id);
            return state.exams.length === 3 && row?.score === 3 &&
                (await getPhoto(row.photoId))?.examId === restored.id;
        }""")
        print(f'{width}px: scoped ZIP, PDF, Excel, corrupt-photo rejection and isolated restore OK')
        page.close()
    browser.close()
