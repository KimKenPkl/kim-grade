"""Browser regression for local appearance settings and print fallback."""
import fitz
from playwright.sync_api import expect, sync_playwright


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.goto("http://localhost:5218/#/backup")

    root = page.locator("html")
    transparency = page.get_by_role("slider", name="Độ trong suốt")
    intensity = page.get_by_role("slider", name="Cường độ hiệu ứng kính")
    contrast = page.get_by_role("checkbox", name="Tăng tương phản")
    expect(transparency).to_have_value("50")
    transparency.focus()
    transparency.press("Home")
    expect(transparency).to_have_attribute("aria-valuetext", "0%")
    intensity.focus()
    intensity.press("Home")
    intensity.press("ArrowRight")
    contrast.check()
    page.get_by_role("button", name="Lưu hiệu ứng").click()
    expect(root).to_have_attribute("data-glass-solid", "true")
    expect(root).to_have_attribute("data-glass-contrast", "true")
    assert page.locator(".card").first.evaluate(
        "(card) => getComputedStyle(card).backdropFilter"
    ) == "none"

    page.reload()
    expect(transparency).to_have_value("0")
    expect(intensity).to_have_value("5")
    expect(contrast).to_be_checked()
    page.get_by_role("button", name="Đặt lại hiệu ứng").click()
    expect(root).to_have_attribute("data-glass-solid", "false")
    expect(root).to_have_attribute("data-glass-contrast", "false")
    expect(transparency).to_have_value("50")
    expect(intensity).to_have_value("100")

    page.emulate_media(color_scheme="dark")
    expect(root).to_have_attribute("data-theme", "dark")
    assert page.locator(".topbar").evaluate("""(bar) => {
        const filter = getComputedStyle(bar).backdropFilter;
        return matchMedia('(prefers-reduced-transparency: reduce)').matches
            ? filter === 'none' : filter.includes('blur(18px)');
    }""")

    page.emulate_media(media="print")
    assert page.locator(".card").first.evaluate(
        "(card) => getComputedStyle(card).backdropFilter"
    ) == "none"
    with page.expect_popup() as opened:
        page.evaluate("""async () => {
            const { printSheets } = await import('/js/render-svg.js');
            printSheets({ name: 'Luyện tập', sheetKind: '3part' }, { copies: 2 });
        }""")
    popup = opened.value
    expect(popup.locator(".page svg")).to_have_count(2)
    with fitz.open(stream=popup.pdf(prefer_css_page_size=True), filetype="pdf") as pdf:
        assert len(pdf) == 2
        for sheet in pdf:
            assert abs(sheet.rect.width - 595.28) < 2
            assert abs(sheet.rect.height - 841.89) < 2
            assert "Luyện tập" in sheet.get_text()
    browser.close()
    print("OK: cài đặt kính, bàn phím, lưu lại sau tải trang và xuất PDF A4 hai trang")
