"""Build a single self-contained HTML file of the UI (for static hosting or a Claude artifact).
Usage: python build_artifact.py out.html"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
read = lambda *p: open(os.path.join(ROOT, *p), encoding="utf-8").read()


def js_json(path):
    return json.dumps(json.loads(read(*path)), ensure_ascii=False).replace("<", "\\u003c")


html = read("index.html")
html = html.replace('<link rel="stylesheet" href="/assets/styles.css">', "<style>\n" + read("styles.css") + "\n</style>")
boot = ("<script>window.TM_INLINE=true;window.TM_PROMPTS=" + js_json(("prompts.json",))
        + ";window.TM_DEMO=" + js_json(("demo.json",)) + ";</script>")
html = html.replace('<script src="/assets/render.js"></script>', boot + "\n<script>\n" + read("render.js") + "\n</script>")
html = html.replace('<script src="/assets/app.js"></script>', "<script>\n" + read("app.js") + "\n</script>")
open(sys.argv[1], "w", encoding="utf-8").write(html)
print("wrote", sys.argv[1], len(html), "bytes")
