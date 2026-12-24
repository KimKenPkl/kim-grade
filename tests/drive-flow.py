"""Đồng bộ Google Drive cá nhân (mock Google Identity + Drive API).

Kết nối -> đẩy kỳ thi + ảnh lên Drive -> máy thứ hai nhận bài -> ảnh tải lười khi
mở chi tiết -> ngoại tuyến chấm và xếp hàng, có mạng tự gửi -> xung đột có lựa chọn
-> ngắt kết nối không xoá dữ liệu Drive.
"""
import json
import re
import time
import urllib.parse

from playwright.sync_api import expect, sync_playwright

BASE = 'http://localhost:5218/'

GIS_MOCK = """
(() => {
  window.__tokenPrompts = [];
  window.google = {
    accounts: {
      oauth2: {
        initTokenClient(cfg) {
          return {
            requestAccessToken(opts) {
              window.__tokenPrompts.push((opts && opts.prompt) || '');
              setTimeout(() => cfg.callback({ access_token: 'mock-access-token', expires_in: 3600 }), 0);
            },
          };
        },
      },
    },
  };
})();
"""


class MockDrive:
    def __init__(self):
        self.files = {}
        self.seq = 0
        self.requests = []

    def add(self, name='', mime='', props=None, data=b''):
        self.seq += 1
        fid = f'f{self.seq}'
        self.files[fid] = {
            'id': fid,
            'name': name,
            'mimeType': mime,
            'appProperties': dict(props or {}),
            'bytes': bytearray(data),
        }
        return fid

    def of_kind(self, kind):
        return [f for f in self.files.values() if f['appProperties'].get('kind') == kind]

    def sync_doc(self):
        files = self.of_kind('exam-sync')
        assert len(files) == 1, f'phải có đúng 1 tệp exam-sync, đang có {len(files)}'
        return json.loads(bytes(files[0]['bytes']).decode('utf-8'))


def json_route(route, status, obj):
    route.fulfill(status=status, content_type='application/json', body=json.dumps(obj).encode('utf-8'))


def make_handler(mock):
    def handler(route):
        req = route.request
        parsed = urllib.parse.urlparse(req.url)
        host = parsed.hostname or ''
        path = parsed.path
        method = req.method
        query = urllib.parse.parse_qs(parsed.query)
        body = req.post_data_buffer or b''
        mock.requests.append((method, host, path))
        if host == 'oauth2.googleapis.com':
            json_route(route, 200, {})
            return
        if host == 'upload.mock':
            fid = path.rsplit('/', 1)[-1]
            rec = mock.files.get(fid)
            if not rec:
                json_route(route, 404, {'error': {'message': 'unknown upload'}})
                return
            rec['bytes'] = bytearray(body)
            json_route(route, 200, {'id': fid, 'name': rec['name'], 'mimeType': rec['mimeType'], 'size': len(body)})
            return
        if host == 'www.googleapis.com' and path.startswith('/upload/drive/v3/files'):
            meta = json.loads(body.decode('utf-8') or '{}')
            if path.startswith('/upload/drive/v3/files/'):
                fid = path.rsplit('/', 1)[-1]
                rec = mock.files.get(fid)
                if not rec:
                    json_route(route, 404, {'error': {'message': 'not found'}})
                    return
                rec['name'] = meta.get('name', rec['name'])
                rec['mimeType'] = meta.get('mimeType', rec['mimeType'])
                rec['appProperties'] = dict(meta.get('appProperties') or {})
            else:
                fid = mock.add(meta.get('name', ''), meta.get('mimeType', ''), meta.get('appProperties') or {})
            route.fulfill(
                status=200,
                headers={
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Expose-Headers': 'Location',
                    'Location': f'https://upload.mock/session/{fid}',
                },
                body='',
            )
            return
        if host == 'www.googleapis.com':
            if path == '/drive/v3/about':
                json_route(route, 200, {'user': {'emailAddress': 'gv@example.com', 'displayName': 'Giáo viên Hóa'}})
                return
            if path == '/drive/v3/files' and method == 'GET':
                files = [
                    {
                        'id': f['id'], 'name': f['name'], 'mimeType': f['mimeType'],
                        'size': str(len(f['bytes'])), 'appProperties': f['appProperties'],
                    }
                    for f in mock.files.values()
                ]
                json_route(route, 200, {'files': files})
                return
            if path == '/drive/v3/files' and method == 'POST':
                meta = json.loads(body.decode('utf-8') or '{}')
                fid = mock.add(meta.get('name', ''), meta.get('mimeType', ''), meta.get('appProperties') or {})
                json_route(route, 200, {'id': fid})
                return
            m = re.match(r'^/drive/v3/files/([^/]+)$', path)
            if m:
                fid = urllib.parse.unquote(m.group(1))
                rec = mock.files.get(fid)
                if method == 'DELETE':
                    mock.files.pop(fid, None)
                    route.fulfill(status=204, body='')
                    return
                if method == 'GET':
                    if not rec:
                        json_route(route, 404, {'error': {'message': 'not found'}})
                        return
                    if query.get('alt') == ['media']:
                        route.fulfill(
                            status=200,
                            content_type=rec['mimeType'] or 'application/octet-stream',
                            body=bytes(rec['bytes']),
                        )
                    else:
                        json_route(route, 200, {
                            'id': fid, 'name': rec['name'], 'mimeType': rec['mimeType'],
                            'size': str(len(rec['bytes'])), 'appProperties': rec['appProperties'],
                        })
                    return
        json_route(route, 500, {'error': {'message': f'unmocked {method} {req.url}'}})

    return handler


def wait_until(page, fn, timeout=10.0, what='điều kiện'):
    """Chờ điều kiện nhưng vẫn bơm event Playwright để route giả lập Google Drive được xử lý.

    `time.sleep` sẽ chặn dispatcher của Playwright sync API, khiến route handler
    (mock Drive) không bao giờ chạy; phải chờ bằng page.wait_for_timeout.
    """
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        last = fn()
        if last:
            return last
        page.wait_for_timeout(150)
    raise AssertionError(f'Hết thời gian chờ {what} (lần cuối: {last!r})')


def synced_state(page):
    return page.evaluate("""async () => {
        const { getSyncStatus } = await import('/js/sync.js');
        const s = getSyncStatus();
        return s.connected === true && s.live === true && s.state === 'synced' && s.pending === 0;
    }""")


def wait_synced(page, mock, sbds, what, timeout=15):
    """Chờ cả trang báo đã đồng bộ xong lẫn tệp exam-sync trên Drive có đúng danh sách SBD."""
    def ok():
        if not synced_state(page):
            return False
        try:
            return sorted(r['sbd'] for r in mock.sync_doc()['results']) == sbds
        except AssertionError:
            return False
    wait_until(page, ok, timeout=timeout, what=what)


def drive_card(page):
    return page.locator('section.card', has=page.get_by_role('heading', name='Đồng bộ Google Drive cá nhân'))


def seed_exam(page):
    return page.evaluate("""async () => {
        const { saveExam, upsertResult, setActiveExam } = await import('/js/state.js');
        const { cloneSections } = await import('/js/grader.js');
        const canvas = document.createElement('canvas');
        canvas.width = 32; canvas.height = 48;
        const img = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg'));
        const ex = await saveExam({
            name: 'Kiểm tra 1 tiết', sheetKind: 'bgd-2025', sections: cloneSections('bgd-2025'),
            keys: {}, codes: ['0101'],
        });
        await upsertResult({
            examId: ex.id, sbd: '00123', code: '0101', score: 6.5, max: 10,
            answers: { part1: [], part2: [], part3: [] },
        }, { scanPhoto: { examId: ex.id, sbd: '00123', blob: img, w: 32, h: 48 } });
        await setActiveExam(ex.id);
        return ex.id;
    }""")


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for width in (390, 1280):
        mock = MockDrive()
        handler = make_handler(mock)

        def new_context():
            ctx = browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block')
            ctx.add_init_script(GIS_MOCK)
            for pattern in (
                'https://www.googleapis.com/**',
                'https://upload.mock/**',
                'https://oauth2.googleapis.com/**',
            ):
                ctx.route(pattern, handler)
            return ctx

        # ---------------- Máy A: tạo kỳ thi, kết nối, đẩy lên Drive
        ctx_a = new_context()
        page = ctx_a.new_page()
        page.goto(BASE)
        seed_exam(page)
        page.goto(BASE + '#/backup')

        expect(drive_card(page).locator('.card-head .pill')).to_have_text('Chờ đồng bộ 1')
        expect(drive_card(page).get_by_text('Chưa kết nối Google Drive', exact=False)).to_be_visible()
        drive_card(page).get_by_role('button', name='Kết nối Google Drive').click()
        expect(drive_card(page).locator('.card-head .pill')).to_have_text('Đã đồng bộ', timeout=15000)
        expect(drive_card(page).get_by_text('gv@example.com', exact=False)).to_be_visible()
        wait_synced(page, mock, ['00123'], 'máy A đẩy kỳ thi đầu lên Drive')

        assert page.evaluate('() => window.__tokenPrompts') == [''], 'lần kết nối đầu không ép chọn tài khoản'
        conn = page.evaluate("() => JSON.parse(localStorage.getItem('kim-grade-drive') || 'null')")
        assert conn and conn['email'] == 'gv@example.com' and conn['folderId'], conn
        assert 'accessToken' not in json.dumps(conn), 'token chỉ ở bộ nhớ tab, không ghi localStorage'
        assert page.evaluate("() => JSON.stringify(localStorage).includes('mock-access-token')") is False

        assert len(mock.of_kind('root')) == 1, 'phải tạo thư mục KIM Grade'
        doc = mock.sync_doc()
        assert doc['app'] == 'kim-grade' and doc['format'] == 1
        assert doc['exam']['name'] == 'Kiểm tra 1 tiết'
        assert [r['sbd'] for r in doc['results']] == ['00123']
        assert doc['results'][0]['score'] == 6.5
        photos = mock.of_kind('exam-photo')
        assert len(photos) == 1, f'cần 1 ảnh trên Drive, có {len(photos)}'
        assert bytes(photos[0]['bytes']).startswith(b'\xff\xd8')
        assert doc['photos'][0]['sha256'] and doc['photos'][0]['key'] == photos[0]['appProperties']['photoKey']
        for f in mock.files.values():
            assert b'GOCSPX-' not in bytes(f['bytes']), 'không được nhúng client_secret vào tệp Drive'

        # ---------------- Đổi tài khoản Drive: phải có prompt select_account
        drive_card(page).get_by_role('button', name='Đổi tài khoản Drive').click()
        page.locator('.modal').get_by_role('button', name='Đổi tài khoản').click()
        wait_until(page, lambda: 'select_account' in page.evaluate('() => window.__tokenPrompts'), what='prompt chọn tài khoản')
        expect(drive_card(page).locator('.card-head .pill')).to_have_text('Đã đồng bộ', timeout=15000)
        wait_synced(page, mock, ['00123'], 'máy A đồng bộ lại sau khi đổi tài khoản')

        # ---------------- KIM Vault lên Drive và thay bản cũ sau khi xác minh
        page.goto(BASE + '#/results')
        page.get_by_role('button', name='Lưu vào KIM Vault').click()
        expect(page.get_by_text('Đã tải lên Google Drive và đọc lại xác minh SHA-256', exact=False)).to_be_visible(timeout=15000)
        vaults = mock.of_kind('exam-vault')
        assert len(vaults) == 1 and bytes(vaults[0]['bytes']).startswith(b'PK')
        assert vaults[0]['name'].startswith('kim-vault-') and vaults[0]['name'].endswith('.zip')

        page.evaluate("""async () => {
            const { state, upsertResult } = await import('/js/state.js');
            const exam = state.exams.find((e) => e.name === 'Kiểm tra 1 tiết');
            await upsertResult({
                examId: exam.id, sbd: '00456', code: '0101', score: 8, max: 10,
                answers: { part1: [], part2: [], part3: [] },
            });
        }""")
        page.get_by_role('button', name='Lưu vào KIM Vault').click()
        expect(page.get_by_text('đã thay 1 bản cũ', exact=False)).to_be_visible(timeout=15000)
        vaults = mock.of_kind('exam-vault')
        assert len(vaults) == 1, 'phải chỉ còn 1 bản KIM Vault cho kỳ thi này'
        assert len(mock.of_kind('root')) == 1
        wait_synced(page, mock, ['00123', '00456'], 'máy A đẩy bài 00456 lên Drive trước khi máy B kết nối')

        # ---------------- Máy B (máy mới): kết nối nhận bài về, ảnh tải lười khi mở chi tiết
        ctx_b = new_context()
        page_b = ctx_b.new_page()
        page_b.goto(BASE + '#/backup')
        drive_card(page_b).get_by_role('button', name='Kết nối Google Drive').click()
        expect(drive_card(page_b).locator('.card-head .pill')).to_have_text('Đã đồng bộ', timeout=15000)
        wait_synced(page_b, mock, ['00123', '00456'], 'máy B nhận kỳ thi và bài từ Drive')

        state_b = page_b.evaluate("""async () => {
            const { state, getPhoto } = await import('/js/state.js');
            const exam = state.exams.find((e) => e.name === 'Kiểm tra 1 tiết');
            const rows = state.results
                .filter((r) => r.examId === exam?.id)
                .sort((a, b) => String(a.sbd).localeCompare(String(b.sbd)));
            const photo = rows[0]?.photoId ? await getPhoto(rows[0].photoId) : null;
            return { exams: state.exams.length, sbds: rows.map((r) => r.sbd), photo: !!photo?.blob };
        }""")
        assert state_b == {'exams': 1, 'sbds': ['00123', '00456'], 'photo': False}, state_b

        page_b.goto(BASE + '#/results')
        page_b.locator('.results-table tbody tr').first.click()
        expect(page_b.locator('.modal .detail-photo img')).to_be_visible(timeout=15000)
        expect(page_b.get_by_text('Không đọc được ảnh phiếu.', exact=False)).to_have_count(0)
        has_photo = page_b.evaluate("""async () => {
            const { state, getPhoto } = await import('/js/state.js');
            const row = state.results.find((r) => r.sbd === '00123');
            const photo = row?.photoId ? await getPhoto(row.photoId) : null;
            return !!photo?.blob && photo.blob.size > 0;
        }""")
        assert has_photo, 'ảnh phiếu sau khi tải lười phải được lưu vào IndexedDB'
        page_b.locator('.modal').get_by_role('button', name='Đóng', exact=True).first.click()

        # ---------------- Máy B ngoại tuyến: vẫn chấm, xếp hàng chờ, có mạng tự gửi
        page_b.evaluate("""async () => {
            Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
            const { state, upsertResult } = await import('/js/state.js');
            const exam = state.exams[0];
            await upsertResult({
                examId: exam.id, sbd: '00789', code: '0101', score: 9, max: 10,
                answers: { part1: [], part2: [], part3: [] },
            });
        }""")
        status = page_b.evaluate("""async () => {
            const { getSyncStatus } = await import('/js/sync.js');
            const s = getSyncStatus();
            return { state: s.state, pending: s.pending, offline: s.online === false };
        }""")
        assert status['state'] == 'offline' and status['pending'] >= 1 and status['offline'], status
        assert any(r['sbd'] == '00789' for r in page_b.evaluate("""async () => {
            const { state } = await import('/js/state.js');
            return state.results.map((r) => ({ sbd: r.sbd, score: r.score }));
        }""")), 'ngoại tuyến vẫn phải chấm và lưu bài trên máy'

        page_b.wait_for_timeout(2000)  # để lần auto-sync (1,4 s) chạy khi vẫn ngoại tuyến
        sbds_before = sorted(r['sbd'] for r in mock.sync_doc()['results'])
        assert '00789' not in sbds_before, 'đang ngoại tuyến thì chưa được gửi lên Drive'

        page_b.evaluate("""() => {
            Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
            window.dispatchEvent(new Event('online'));
        }""")
        wait_until(
            page_b,
            lambda: sorted(r['sbd'] for r in mock.sync_doc()['results']) == ['00123', '00456', '00789'],
            timeout=12, what='có mạng thì tự đẩy bài 00789 lên Drive',
        )
        wait_until(
            page_b,
            lambda: page_b.evaluate("""async () => {
                const { getSyncStatus } = await import('/js/sync.js');
                const s = getSyncStatus();
                return s.pending === 0 && s.state === 'synced';
            }"""),
            timeout=12, what='máy B về trạng thái Đã đồng bộ',
        )
        phone_row = next(r for r in mock.sync_doc()['results'] if r['sbd'] == '00789')
        assert phone_row['score'] == 9

        # ---------------- Xung đột: hiện lựa chọn, không âm thầm ghi đè
        page.evaluate("""async () => {
            const { hashResult } = await import('/js/sync.js');
            const { state, resultsFor } = await import('/js/state.js');
            const s = JSON.parse(localStorage.getItem('kim-grade-sync'));
            const key = Object.keys(s.exams)[0];
            const exam = state.exams.find((e) => e.syncKey === key);
            const row = resultsFor(exam.id).find((r) => r.sbd === '00123');
            const remoteRow = { ...row, score: 7.5, updatedAt: new Date().toISOString() };
            s.exams[key].conflicts = [{
                type: 'result', sbd: '00123',
                message: 'Bài SBD 00123 đã sửa ở cả máy này và trên Drive thành hai bản khác nhau.',
                localHash: hashResult(row), remoteHash: hashResult(remoteRow),
                localUpdatedAt: row.updatedAt || '', remoteUpdatedAt: remoteRow.updatedAt,
            }];
            s.pending = [];
            localStorage.setItem('kim-grade-sync', JSON.stringify(s));
        }""")
        page.goto(BASE + '#/backup')
        page.reload()
        expect(drive_card(page).locator('.card-head .pill')).to_have_text('Xung đột 1', timeout=10000)
        expect(drive_card(page).get_by_role('button', name='Giữ bản trên máy này')).to_be_visible()
        expect(drive_card(page).get_by_role('button', name='Lấy bản trên Drive')).to_be_visible()
        drive_card(page).get_by_role('button', name='Giữ bản trên máy này').click()
        expect(drive_card(page).locator('.card-head .pill')).to_have_text('Đã đồng bộ', timeout=15000)
        conflicts_left = page.evaluate("""() => {
            const s = JSON.parse(localStorage.getItem('kim-grade-sync'));
            return Object.values(s.exams).reduce((n, r) => n + (r.conflicts?.length || 0), 0);
        }""")
        assert conflicts_left == 0, 'sau khi chọn giữ bản phải hết xung đột'

        # ---------------- Ngắt kết nối: dữ liệu Drive giữ nguyên, máy vẫn còn dữ liệu
        files_before = len(mock.files)
        drive_card(page).get_by_role('button', name='Ngắt kết nối').click()
        page.locator('.modal').get_by_role('button', name='Ngắt kết nối').click()
        expect(page.get_by_text('Đã ngắt kết nối Google Drive trên máy này', exact=False)).to_be_visible(timeout=10000)
        expect(drive_card(page).locator('.card-head .pill')).to_have_text('Chưa kết nối', timeout=10000)
        assert page.evaluate("() => localStorage.getItem('kim-grade-drive') === null")
        assert len(mock.files) == files_before, 'ngắt kết nối không được xoá gì trên Drive'
        assert page.evaluate("""async () => {
            const { state } = await import('/js/state.js');
            return state.exams.length === 1 && state.results.length >= 2;
        }"""), 'ngắt kết nối không được xoá dữ liệu trên máy'

        print(f'{width}px: Google Drive connect/sync, second device adopt, lazy photo, offline queue, conflict choice, disconnect OK')
        ctx_a.close()
        ctx_b.close()
    browser.close()
