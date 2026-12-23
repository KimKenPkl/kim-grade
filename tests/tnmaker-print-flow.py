"""Focused SVG safety, error recovery and Android bridge contract tests.

Uses a browser and a simulated Java bridge, not a physical Android device.
Run against scripts/serve.mjs --port 5218.
"""
import re
from pathlib import Path

import fitz
from playwright.sync_api import expect, sync_playwright

BASE = 'http://localhost:5218'
REPO = Path(__file__).resolve().parents[1]


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        context = browser.new_context(service_workers='block')
        page = context.new_page()
        page.goto(BASE)
        result = page.evaluate("""async () => {
            const {TNMAKER_CATALOG: catalog} = await import('/js/tnmaker-catalog.js');
            const {validateTNMakerSvg, printTNMakerTemplate} = await import('/js/tnmaker-print.js');
            for (const template of catalog) {
                const svg = await (await fetch(template.svg)).text();
                const safe = validateTNMakerSvg(svg, template);
                if (!safe.includes('<path ')) throw new Error(template.id);
            }
            const template = catalog[0];
            const svg = await (await fetch(template.svg)).text();
            const invalid = [
                svg.replace('</svg>', '<script>alert(1)</script></svg>'),
                svg.replace('</svg>', '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject></svg>'),
                svg.replace('<path ', '<path onload="alert(1)" '),
                svg.replace('<path ', '<path href="https://example.invalid/track" '),
                svg.replace('fill="white"', 'fill="url(https://example.invalid/track)"'),
                svg.replace('xmlns="http://www.w3.org/2000/svg"', 'xmlns="https://example.invalid"'),
                svg.replace('viewBox="0 0 ', 'viewBox="1 0 '),
                '<svg>', '', 'x'.repeat(3000001),
            ];
            for (const text of invalid) {
                let rejected = false;
                try { validateTNMakerSvg(text, template); } catch { rejected = true; }
                if (!rejected) throw new Error('Unsafe SVG was accepted');
            }
            window.open = () => null;
            for (const count of [0, -1, 1.5, 21, NaN, Infinity]) {
                let message;
                try { printTNMakerTemplate(template.id, svg, count); } catch (error) { message = error.message; }
                if (!message?.includes('1 đến 20')) throw new Error('Invalid copies not rejected');
            }
            let popupMessage;
            try { printTNMakerTemplate(template.id, svg); } catch (error) { popupMessage = error.message; }
            if (!popupMessage?.includes('popup')) throw new Error('Popup rejection not surfaced');
            return {templates:catalog.length, rejected:invalid.length};
        }""")
        print(f'SVG validation: {result["templates"]}/32 originals accepted, {result["rejected"]} malformed/unsafe inputs rejected; copy count and popup errors OK')
        context.close()

        context = browser.new_context(service_workers='block')
        page = context.new_page()
        page.goto(BASE)
        template_id = 'TN_Horizontal_4MD'
        svg_url = f'**/assets/tnmaker/{template_id}.svg'
        page.route(svg_url, lambda route: route.fulfill(status=503, body='unavailable'))
        page.evaluate("""async id => (await import('/js/ui/templates.js')).openTNMakerPrint(id)""", template_id)
        dialog = page.get_by_role('dialog', name='In mẫu gốc TNMaker', exact=True)
        retry = dialog.get_by_role('button', name='Thử tải lại', exact=True)
        expect(retry).to_be_visible()
        print_button = dialog.get_by_role('button', name='In đúng mẫu TNMaker', exact=True)
        expect(print_button).to_be_disabled()
        page.unroute(svg_url)
        retry.click()
        expect(print_button).to_be_enabled()
        expect(retry).to_be_hidden()
        # An HTTP-200 HTML page must never be downloaded as a PDF.
        page.route(f'**/assets/tnmaker/{template_id}.pdf', lambda route: route.fulfill(
            status=200, content_type='text/html', body='<html>not a PDF</html>'))
        downloads = []
        page.on('download', lambda download: downloads.append(download))
        dialog.get_by_role('button', name='Tải PDF từ vector gốc', exact=True).click()
        expect(page.get_by_text('Tệp tải về không phải PDF.', exact=True)).to_be_visible()
        expect(dialog.get_by_role('button', name='Tải PDF từ vector gốc', exact=True)).to_be_enabled()
        assert not downloads
        print('Recovery: HTTP failure keeps print disabled, retry succeeds, HTML-as-PDF rejected')
        context.close()

        # Capture print HTML for different source sizes/orientations, no printer.
        context = browser.new_context(service_workers='block')
        page = context.new_page()
        page.goto(BASE)
        for template_id in ('TN_Horizontal', 'TN_Horizontal_2025_4MD', 'TN_2025_Official'):
            payload = page.evaluate("""async id => {
                const {tnmakerTemplate} = await import('/js/tnmaker-catalog.js');
                const {loadTNMakerSvg,printTNMakerTemplate} = await import('/js/tnmaker-print.js');
                const template = tnmakerTemplate(id);
                const svg = await loadTNMakerSvg(id);
                let html = '';
                window.open = () => ({document:{open(){},write(s){html+=s},close(){}}});
                printTNMakerTemplate(id,svg,2);
                return {html,width:template.width,height:template.height};
            }""", template_id)
            paper = context.new_page()
            paper.set_content(re.sub(r'<script>.*?</script>', '', payload['html'], flags=re.S))
            pdf = paper.pdf(prefer_css_page_size=True, print_background=True)
            with fitz.open(stream=pdf, filetype='pdf') as document:
                assert len(document) == 2, (template_id, len(document))
                assert abs(document[0].rect.width - payload['width']) < 1, template_id
                assert abs(document[0].rect.height - payload['height']) < 1, template_id
            paper.close()
        print('Print geometry: A5 horizontal, three-part horizontal and official dimensions preserved; 2 copies = 2 pages')

        page.evaluate("""() => {
            window.__nativePrints = 0;
            window.__export = {bytes:0};
            window.CPNative = {
                printPage(){window.__nativePrints++}, toast(message){throw new Error(message)},
                begin(name,mime,bytes){window.__export={name,mime,bytes,received:0}},
                chunk(data){window.__export.received += atob(data).length}, finish(){window.__export.done=true}
            };
        }""")
        page.add_script_tag(path=str(REPO / 'android/native-bridge.js'))
        native = page.evaluate("""async () => {
            const {loadTNMakerSvg,printTNMakerTemplate} = await import('/js/tnmaker-print.js');
            const svg = await loadTNMakerSvg('TN_Horizontal');
            printTNMakerTemplate('TN_Horizontal',svg,2);
            const host = document.querySelector('#cp-print-host');
            const data = {prints:window.__nativePrints, pages:host.querySelectorAll('.page').length,
                scripts:host.querySelectorAll('script').length, paths:host.querySelectorAll('path').length};
            window.dispatchEvent(new Event('afterprint'));
            data.cleaned = !document.querySelector('#cp-print-host') && !document.querySelector('#cp-print-style');
            return data;
        }""")
        assert native['prints'] == 1 and native['pages'] == 2 and native['scripts'] == 0
        assert native['paths'] > 0 and native['cleaned']
        page.evaluate("""async () => (await import('/js/tnmaker-print.js')).downloadTNMakerPdf('TN_Horizontal')""")
        page.wait_for_function('window.__export.done === true')
        exported = page.evaluate('window.__export')
        assert exported['name'] == 'TN_Horizontal.pdf' and exported['mime'] == 'application/pdf'
        assert exported['bytes'] == exported['received'] and exported['bytes'] > 1000
        print('Android bridge simulation: native print invoked, 2 vector pages, afterprint cleanup and full PDF export OK (not a physical-device test)')
        context.close()
        browser.close()


if __name__ == '__main__':
    main()
