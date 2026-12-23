"""Simulate an IndexedDB quota failure without using real student data."""
import base64

from playwright.sync_api import expect, sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page()
    page.goto("http://localhost:5218/#/scan")
    image = page.evaluate("""async () => {
        const { cloneSections } = await import('./js/grader.js');
        const { state, saveExam, setActiveExam } = await import('./js/state.js');
        const { renderSheetImage } = await import('./js/raster.js');
        const sheetKind = 'tc-2-0-0-a5-m3';
        await saveExam({
          name: 'Quota test', sheetKind, sections: cloneSections(sheetKind),
          codes: ['012'], keys: { '012': { part1: ['E', 'A'], part2: [], part3: [] } }
        });
        await setActiveExam(state.exams.find(e => e.name === 'Quota test').id);
        const { width, height, data } = renderSheetImage(sheetKind, {
          sbd: '00123456', code: '012', part1: ['E', 'A']
        });
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
        return canvas.toDataURL().split(',')[1];
    }""")
    page.reload()
    expect(page.get_by_role("checkbox", name="Tự lưu ảnh đọc được")).to_be_checked()
    page.evaluate("""() => {
        window.originalPut = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          if (this.name === 'photos') throw new DOMException('Test quota', 'QuotaExceededError');
          return window.originalPut.apply(this, args);
        };
    }""")
    page.locator("input[type=file][multiple]").first.set_input_files({
        "name": "test.png", "mimeType": "image/png", "buffer": base64.b64decode(image)
    })
    review = page.get_by_role("dialog", name="Soát phiếu đã quét")
    expect(review).to_be_visible()
    expect(page.locator(".queue-item")).to_contain_text("Bộ nhớ đầy")

    def counts():
        return page.evaluate("""async () => {
            const { dbAll, STORES } = await import('./js/store.js');
            return Promise.all([STORES.results, STORES.photos].map(async store => (await dbAll(store)).length));
        }""")

    assert counts() == [0, 0]
    page.evaluate("() => { IDBObjectStore.prototype.put = window.originalPut; }")
    review.get_by_role("button", name="Lưu & bài tiếp").click()
    expect(review).to_be_hidden()
    assert counts() == [1, 1]
    print("Quota: chưa lưu, không ghi lẻ, giữ phiếu và thử lại thành công")
    browser.close()
