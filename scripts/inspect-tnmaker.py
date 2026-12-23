"""Inspect offline TNMaker reference exports; never download or copy artwork into the app."""
import argparse
import json
from pathlib import Path


def center(element):
    x0, y0, x1, y1 = element["b"]
    return ((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2)


def question_ovals(elements, *, is_unt):
    """Filter vector outlines, excluding text paths and frames."""
    for e in elements:
        if not e.get("b"):
            continue
        x0, y0, x1, y1 = e["b"]
        w, h = x1 - x0, y1 - y0
        if not (7 <= w <= 15 and abs(w - h) < 0.35):
            continue
        curves = e["d"].count("C")
        if is_unt:
            if e["fill"] == "#000000" and curves == 8:
                yield center(e)
        elif e["stroke"] and not e["fill"] and curves == 4:
            yield center(e)


def marker_rectangles(elements, protected):
    # QM stores its outer registration marks in the protected geometry.
    outer = [p["rect"] for p in protected if 13 < p["rect"][2] - p["rect"][0] < 14
             and 13 < p["rect"][3] - p["rect"][1] < 14 and "định vị" in p["label"].lower()]
    if len(outer) == 4:
        return [outer[i] for i in (0, 1, 3, 2)]
    candidates = []
    for e in elements:
        if not e.get("b") or e["fill"] not in ("#000000", "#231f20", "#1a1a18"):
            continue
        x0, y0, x1, y1 = e["b"]
        w, h = x1 - x0, y1 - y0
        if 10 < w < 23 and abs(w - h) < 0.35 and "C" not in e["d"] and e["d"].count("L") in (3, 4):
            candidates.append(e["b"])
    if len(candidates) < 4:
        raise ValueError("Không tìm đủ mốc vuông")
    return [
        min(candidates, key=lambda b: sx * (b[0] + b[2]) + sy * (b[1] + b[3]))
        for sx, sy in [(1, 1), (-1, 1), (-1, -1), (1, -1)]
    ]


def inspect(path):
    sheet = json.loads(path.read_text(encoding="utf-8"))
    if sheet["schema"] != "tnm-sheet/1":
        raise ValueError("Không nhận dạng được định dạng TNMaker")
    elems = {element["id"]: element for element in sheet["elements"]}
    is_unt = sheet["id"].startswith("UNT_")
    ovals = lambda items: list(question_ovals(items, is_unt=is_unt))
    code_zone, = (p["rect"] for p in sheet["protect"] if "mã đề" in p["label"].lower())
    code = ovals(e for e in elems.values() if e.get("b") and
                  all(a - 0.1 <= b if i < 2 else b <= a + 0.1
                      for i, (a, b) in enumerate(zip(code_zone, e["b"]))))
    if sheet["id"] == "TN_2025_3MD":
        # Column of printed digit labels to the right of the three fill slots.
        code = [oval for oval in code if oval[0] < 550]
    sbd = ovals(elems[k] for k in sheet["sbd"]["els"])
    if sheet["id"] == "TN_2025_3MD":
        # Two overlapping outlines for each printed label left of the six fill slots.
        sbd = [oval for oval in sbd if oval[0] > 430]
    expected_code = 30 if sheet["id"] == "TN_2025_3MD" else 40
    expected_sbd = (60,) if sheet["id"] == "TN_2025_3MD" else (60, 80)
    if len(code) != expected_code or len(sbd) not in expected_sbd:
        raise ValueError(f"{sheet['id']}: số ô mã đề/SBD khác dự kiến ({len(code)}/{len(sbd)})")
    parts = {}
    for part in sheet["parts"]:
        items = sorted((item for block in part["blocks"] for item in block["items"]), key=lambda i: i["n"])
        if [item["n"] for item in items] != list(range(1, len(items) + 1)):
            raise ValueError(f"{sheet['id']}: số thứ tự câu không liên tục")
        expected = {"p1": 4 if "5DA" not in sheet["id"] else 5, "p2": 8, "p3": 43}[part["id"]]
        rows = [ovals(elems[k] for k in item["els"]) for item in items]
        if any(len(row) != expected for row in rows):
            raise ValueError(f"{sheet['id']} {part['id']}: có câu không đủ ô {expected}")
        parts[part["id"]] = rows
    marks = marker_rectangles(elems.values(), sheet["protect"])
    if len({tuple(m) for m in marks}) != 4:
        raise ValueError(f"{sheet['id']}: mốc trùng")
    return {
        "id": sheet["id"], "width": sheet["w"], "height": sheet["h"],
        "candidateMarkers": marks, "sbd": sbd, "code": code, "parts": parts,
    }

def rows_by_y(ovals):
    rows = []
    for oval in sorted(ovals, key=lambda cell: cell[1]):
        if not rows or oval[1] - rows[-1][0][1] > 2:
            rows.append([])
        rows[-1].append(oval)
    return [sorted(row) for row in rows]


def map_bubbles(data):
    bubbles = []

    def add(section, q, slot, char, oval):
        x, y, r = oval
        bubbles.append([section, q, slot, char, round(x, 3), round(y, 3), round(r, 3)])

    for section in ("sbd", "code"):
        grid = rows_by_y(data[section])
        assert len(grid) == 10 and all(len(row) == len(grid[0]) for row in grid), section
        for digit, row in enumerate(grid):
            for col, oval in enumerate(row):
                add(section, None, col, str(digit), oval)
    for q, row in enumerate(data["parts"]["p1"]):
        assert len(rows_by_y(row)) == 1, (data["id"], q, "p1")
        for char, oval in zip("ABCDE", sorted(row)):
            add("part1", q, 0, char, oval)
    for q, ovals in enumerate(data["parts"].get("p2", [])):
        grid = rows_by_y(ovals)
        assert [len(row) for row in grid] == [2] * 4, (data["id"], q, "p2")
        for idea, row in enumerate(grid):
            for char, oval in zip("\u0110S", row):
                add("part2", q, idea, char, oval)
    for q, ovals in enumerate(data["parts"].get("p3", [])):
        grid = rows_by_y(ovals)
        assert [len(row) for row in grid] == [1, 2] + [4] * 10, (data["id"], q, "p3")
        for char, slots, row in zip("-,0123456789", [(0,), (1, 2)] + [range(4)] * 10, grid):
            for slot, oval in zip(slots, row):
                assert abs(oval[0] - grid[-1][slot][0]) <= 1, (data["id"], q, char, slot)
                add("part3", q, slot, char, oval)
    return bubbles


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--geometry", action="store_true", help="In toàn bộ tọa độ tham chiếu")
    parser.add_argument("--mapped", action="store_true", help="In các ô cùng mã câu, cột và ký tự dự kiến")
    parser.add_argument("--module", type=Path, help="Xuất module tọa độ dành cho KIM Grade")
    args = parser.parse_args()
    layouts = {}
    for file in args.files:
        data = inspect(file)
        if args.mapped or args.module:
            data["bubbles"] = map_bubbles(data)
            for key in ("sbd", "code", "parts"):
                del data[key]
        elif not args.geometry:
            data.update(sbd=len(data["sbd"]), code=len(data["code"]),
                        parts={part: len(rows) for part, rows in data["parts"].items()})
        if args.module:
            layouts[data.pop("id")] = data
        else:
            print(json.dumps(data, ensure_ascii=True, separators=(",", ":")))
    if args.module:
        args.module.write_text(
            "// Generated by scripts/inspect-tnmaker.py from official template geometry. No artwork.\n"
            "export const TNMAKER_GEOMETRY = " + json.dumps(layouts, ensure_ascii=False, separators=(",", ":")) + ";\n",
            encoding="utf-8",
        )
