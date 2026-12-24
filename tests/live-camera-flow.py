"""Exercise automatic capture and decode with a synthetic browser camera."""
from playwright.sync_api import expect, sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    page.goto('http://localhost:5218/')
    page.evaluate("""async () => {
        const { openLiveCamera } = await import('/js/ui/live-camera.js');
        const { buildSheet } = await import('/js/layout.js');
        const { renderSheetImage } = await import('/js/raster.js');
        const { decodeFile } = await import('/js/ui/scan.js');
        const { cloneSections } = await import('/js/grader.js');
        const kind = '3part';
        const image = renderSheetImage(kind, { sbd: '00123456', code: '0101', part1: ['A'] });
        const paper = Object.assign(document.createElement('canvas'), {width: image.width, height: image.height});
        paper.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
        const feed = Object.assign(document.createElement('canvas'), {width: 720, height: 960});
        const ctx = feed.getContext('2d');
        const stream = feed.captureStream(20);
        navigator.mediaDevices.getUserMedia = async () => stream;
        window.cameraResult = null;
        window.drawSheet = false;
        const painter = setInterval(() => {
            ctx.fillStyle = '#ccc';
            ctx.fillRect(0, 0, 720, 960);
            if (window.drawSheet) ctx.drawImage(paper, 145, 145, 465, 660);
        }, 50);
        // Once the preview has a lock, make its first full-size snapshot
        // a different (blank) frame, as if the paper had just moved away.
        const draw = CanvasRenderingContext2D.prototype.drawImage;
        window.rejectedSnapshot = false;
        CanvasRenderingContext2D.prototype.drawImage = function (source, ...rest) {
            if (source instanceof HTMLVideoElement && this.canvas.height > 820 && !window.rejectedSnapshot) {
                window.rejectedSnapshot = true;
                this.fillStyle = '#fff';
                this.fillRect(0, 0, this.canvas.width, this.canvas.height);
                return;
            }
            return draw.call(this, source, ...rest);
        };
        openLiveCamera({
            sheet: buildSheet(kind),
            onFallback: () => { throw new Error('unexpected fallback'); },
            onCapture: async (file) => {
                clearInterval(painter);
                CanvasRenderingContext2D.prototype.drawImage = draw;
                try {
                    const result = await decodeFile(file, { sheetKind: kind, sections: cloneSections(kind) });
                    window.cameraResult = { sbd: result.decoded.sbd, code: result.decoded.code,
                        first: result.decoded.answers.part1[0], stopped: stream.getTracks().every(t => t.readyState === 'ended') };
                } catch (error) { window.cameraResult = { error: String(error) }; }
            },
        });
    }""")
    expect(page.get_by_role('button', name='Chụp ngay')).to_be_enabled()
    expect(page.locator('.camera-status')).to_contain_text('bốn ô đen')
    assert page.evaluate('window.cameraResult === null')
    page.evaluate('window.drawSheet = true')
    page.wait_for_function('window.cameraResult !== null', timeout=15000)
    assert page.evaluate('window.rejectedSnapshot')
    assert page.evaluate('window.cameraResult') == {
        'sbd': '00123456', 'code': '0101', 'first': 'A', 'stopped': True,
    }, page.evaluate('window.cameraResult')
    print('Camera: blank frame ignored, changed snapshot rejected, retry captured and decoded correctly')
