import json
from io import BytesIO
from unittest import TestCase, main
from zipfile import ZipFile

from verify import check_package


def package(*files):
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        archive.writestr("manifest.json", json.dumps({
            "version": "1.2.3",
            "manifest_version": 3,
            "browser_specific_settings": {"gecko": {}},
            "background": {"scripts": ["worker.js"]},
        }))
        for name in files:
            archive.writestr(name, "void 0")
    return data.getvalue()


class PackageTest(TestCase):
    def test_release_inputs(self):
        valid = package("worker.js")
        check_package(valid, "1.2.3", "gecko", 1024)
        for data, version, settings, limit in [
            (valid, "1.2.4", "gecko", 1024),
            (valid, "1.2.3", "safari", 1024),
            (valid, "1.2.3", "gecko", 100),
            (package(), "1.2.3", "gecko", 1024),
            (package("worker.js", "../file"), "1.2.3", "gecko", 1024),
            (package("worker.js", "Worker.js"), "1.2.3", "gecko", 1024),
        ]:
            with self.assertRaises(ValueError):
                check_package(data, version, settings, limit)


if __name__ == "__main__":
    main()
