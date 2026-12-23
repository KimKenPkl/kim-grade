"""Rasterize original TNMaker vectors, then check blank and marked forms.

Pass the directory containing the official template JSON exports.
"""
import argparse
import base64
import html
import io
import json
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

FORMS = {
    "TN_2025_3MD": "tn-2025-3md",
    "QM_2025_4MD": "qm-2025", "QM_2025_40_16_12": "qm-40-16-12",
    "UNT_40_8_6": "unt-2025", "UNT_30_8_10": "unt-30-8-10",
    **{f"TN_{n}_4MD_5DA": f"mc-{n}-5" for n in (20, 40, 60, 100)},
}


def svg(source, marks):
    w, h = source["w"], source["h"]
    paths = []
    for e in source["elements"]:
        if not e.get("d"):
            continue
        rule = "evenodd" if e.get("eo") else "nonzero"
        paths.append(f'<path d="{html.escape(e["d"])}" fill="{html.escape(e["fill"] or "none")}" '
                     f'stroke="{html.escape(e["stroke"] or "none")}" stroke-width="{float(e["sw"] or 0)}" fill-rule="{rule}"/>')
    circles = [f'<circle cx="{x*w/210}" cy="{y*h/297}" r="{r*w/210*0.9}" fill="#333"/>'
               for x, y, r in marks]
    return (f'<svg width="1050" height="1485" viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg">'
            '<rect width="100%" height="100%" fill="white"/>'
            + "".join(paths + circles) + "</svg>")


def main(directory):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        app = browser.new_page()
        app.goto("http://localhost:5218/")
        render = browser.new_page(viewport={"width": 1050, "height": 1485})
        for form, base in FORMS.items():
            source = json.loads((directory / f"{form}.json").read_text(encoding="utf8"))
            kind = f"tnm-{base}"
            marks, expected = app.evaluate("""async (kind) => {
                const { buildSheet, codeDigitsOf } = await import('/js/layout.js');
                const { bubbles } = buildSheet(kind);
                const n = section => Math.max(0, ...bubbles.filter(b => b.section === section).map(b => b.q + 1));
                const width = Math.max(...bubbles.filter(b => b.section === 'sbd').map(b => b.slot)) + 1;
                const sbd = '02791364'.slice(0, width), code = codeDigitsOf(kind) === 3 ? '007' : '0713';
                const five = kind.includes('-5');
                const part1 = Array.from({length: n('part1')}, (_, i) => (five ? 'EABCD' : 'DABC')[i % (five ? 5 : 4)]);
                const part2 = Array.from({length: n('part2')}, (_, i) => i % 2 ? ['S','Đ','Đ','S'] : ['Đ','S','Đ','S']);
                const examples = ['-1,5','12,3','0,12','1234'];
                const part3 = Array.from({length: n('part3')}, (_, i) => examples[i % examples.length]);
                const wanted = {sbd, code, part1, part2, part3};
                const selected = bubbles.filter(b => {
                  const row = wanted[b.section];
                  return b.char === (b.section === 'part1' ? row[b.q]
                    : b.q === null ? row[b.slot] : row[b.q]?.[b.slot]);
                });
                return [selected.map(b => [b.x,b.y,b.r]), { sbd, code, answers: {part1, part2, part3} }];
            }""", kind)
            for filled in (False, True):
                render.set_content("<style>body{margin:0}</style>" + svg(source, marks if filled else []))
                raw = Image.open(io.BytesIO(render.screenshot())).convert("RGBA")
                result = app.evaluate("""async ([kind, encoded]) => {
                    const { buildSheet } = await import('/js/layout.js');
                    const { decodeSheet } = await import('/js/omr.js');
                    return decodeSheet({width:1050,height:1485,data:Uint8Array.from(atob(encoded), c=>c.charCodeAt(0))},
                        buildSheet(kind), {maxWidth:1100});
                }""", [kind, base64.b64encode(raw.tobytes()).decode("ascii")])
                if filled:
                    for key, value in expected.items():
                        assert result[key] == value, (form, key, result[key], value)
                else:
                    assert not result["sbd"] and not result["code"], (form, result["sbd"], result["code"])
                    assert not any(result["answers"]["part1"] + result["answers"]["part3"]), (form, result["answers"])
                    assert not any(c for row in result["answers"]["part2"] for c in row), (form, result["answers"])
            print(form, "blank and marked OK")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    main(parser.parse_args().directory)
