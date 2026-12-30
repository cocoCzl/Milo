"""Gate only installed Milo's direct output, never a browser or printer reprint."""

import hashlib
import json
import re
import sys
from pathlib import Path

from pypdf import PdfReader


def compact(value):
    return "".join(value.split())


def check(path, long_document):
    data = path.read_bytes()
    if not data.startswith(b"%PDF-") or not data.rstrip().endswith(b"%%EOF"):
        raise ValueError(f"{path.name}: incomplete PDF")
    reader = PdfReader(path)
    pages = []
    texts = []
    for page in reader.pages:
        resources = page["/Resources"]
        text = page.extract_text()
        texts.append(text)
        pages.append({
            "characters": len(compact(text)),
            "fonts": len(resources.get("/Font", {}).get_object()) if "/Font" in resources else 0,
            "images": len(page.images),
        })
    raw = "\n\f\n".join(texts)
    path.with_suffix(".txt").write_text(raw, encoding="utf-8")
    body = compact(raw)
    errors = []
    if not pages or not pages[0]["fonts"] or "file:///" in body:
        errors.append("Missing fonts, empty PDF or local cache path printed")
    if long_document:
        expected = ["Milo long document", "中文标点：搜索、复制！", "AZ-9012 #50% (a+b)", "END-98765"]
        expected.extend(f"Row-{i:03d} 中文第{i}段，内容完整。" for i in range(1, 97))
        if len(pages) < 3 or any(not p["characters"] or not p["fonts"] for p in pages):
            errors.append("Expected multiple non-empty pages with embedded text")
        if re.findall(r"Row-(\d{3})", body) != [f"{i:03d}" for i in range(1, 97)]:
            errors.append("Missing, repeated or out-of-order paragraphs")
    else:
        expected = ["Task export regression", "中文导出验证：任务状态、图片与分页。",
                    "Shape the draft", "Review the outline", "Nested pending", "Nested complete",
                    "Area", "Status", "Export", "Test", 'const product = "Milo"', "Start", "End"]
        if len(pages) != 2 or not pages[1]["images"]:
            errors.append("Expected two pages including the large PNG on page two")
    errors.extend(f"Missing {term}" for term in expected if compact(term) not in body)
    report = {"file": path.name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
              "pages": pages, "expected": len(expected), "errors": errors}
    path.with_suffix(".check.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    if errors:
        raise ValueError(f"{path.name}: {ascii(errors)}")
    print(f"{ascii(path.name)}: {len(pages)} pages, {len(expected)} text checks passed")


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    for name in ["actual-direct.pdf", "replaced.pdf", "retry.pdf"]:
        check(folder / name, False)
    check(folder / "长文 #50%.pdf", True)
