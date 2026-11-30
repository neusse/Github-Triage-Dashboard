import re
import unittest

from project_server import WEB, WEB_FILE


class WebFileRouteTest(unittest.TestCase):
    def test_serves_only_flat_page_files(self):
        for path in ("/web/app.js", "/web/dashboard.css", "/web/workflow-editor.js"):
            self.assertTrue(WEB_FILE.fullmatch(path), path)
        for path in ("/web/../triage.py", "/web/a/b.js", "/web/%2e%2e/x.js", "/web/App.js",
                     "/web/x.min.js", "/web/dashboard.html", "/web/.js"):
            self.assertFalse(WEB_FILE.fullmatch(path), path)

    def test_every_script_the_page_loads_is_servable(self):
        page = (WEB / "dashboard.html").read_text(encoding="utf-8")
        names = re.findall(r'(?:src|href)="(/web/[^"]+)"', page)
        self.assertGreater(len(names), 10)
        for name in names:
            self.assertTrue(WEB_FILE.fullmatch(name), name)
            self.assertTrue((WEB / name.removeprefix("/web/")).is_file(), name)


if __name__ == "__main__":
    unittest.main()
