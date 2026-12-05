"""Release 1.0.0 (Phase 5): the setup, start and packaging pieces. No models, no network."""

import json
import os
import socket
import sys
import types
import zipfile
from pathlib import Path

import pytest
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
from backend import config
from backend import serve as run_backend
from backend.devtools import build_release
from backend.install import self_test
from backend.full_pipeline import TranslatedRegion


# --- where the OCR models are looked for ------------------------------------------------

@pytest.fixture
def project_models(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "PROJECT_PADDLE_HOME", tmp_path / "paddlex")
    monkeypatch.setenv("PADDLE_PDX_CACHE_HOME", "placeholder")
    monkeypatch.delenv("PADDLE_PDX_CACHE_HOME")
    return tmp_path / "paddlex"


def test_models_installed_in_the_project_are_used(project_models):
    (project_models / "official_models").mkdir(parents=True)
    config.use_project_paddle_models()
    assert os.environ["PADDLE_PDX_CACHE_HOME"] == str(project_models)


def test_without_them_the_users_own_cache_is_left_alone(project_models):
    config.use_project_paddle_models()
    assert "PADDLE_PDX_CACHE_HOME" not in os.environ


def test_an_explicit_cache_location_wins(project_models, monkeypatch):
    (project_models / "official_models").mkdir(parents=True)
    monkeypatch.setenv("PADDLE_PDX_CACHE_HOME", "elsewhere")
    config.use_project_paddle_models()
    assert os.environ["PADDLE_PDX_CACHE_HOME"] == "elsewhere"


# --- self test --------------------------------------------------------------------------

def region(text, fallback=False):
    status = "fallback" if fallback else "ok"
    return TranslatedRegion("x", text, 0.9, [], 0.0, translation_status=status)


class Pipeline:
    def __init__(self, regions=None, error=None):
        self.regions, self.error, self.asked = regions, error, []

    def run(self, image, source_language, target_language):
        self.asked.append((source_language, target_language, image.shape))
        if self.error:
            raise self.error
        return types.SimpleNamespace(regions=self.regions)


def test_self_test_reads_a_bundled_picture_in_every_language(capsys):
    pipeline = Pipeline([region("Hello.")])
    assert self_test.main(pipeline) == 0
    assert [asked[:2] for asked in pipeline.asked] == [("ja", "en"), ("ko", "en"), ("zh", "en")]
    assert "Ready" in capsys.readouterr().out


@pytest.mark.parametrize("pipeline", [
    Pipeline([]),
    Pipeline([region("original", fallback=True)]),
    Pipeline(error=FileNotFoundError("model missing")),
])
def test_self_test_fails_clearly(pipeline, capsys):
    assert self_test.main(pipeline) == 1
    output = capsys.readouterr().out
    assert "Ready" not in output
    assert "setup.bat" in output


def test_self_test_pictures_are_large_enough_to_translate():
    for language in ("ja", "ko", "zh"):
        with Image.open(ROOT / "backend" / "install" / "selftest" / f"{language}.png") as picture:
            assert min(picture.size) >= config.MIN_IMAGE_DIMENSION


# --- starting the server ----------------------------------------------------------------

def test_a_busy_port_is_reported_instead_of_starting(monkeypatch, tmp_path, capsys):
    started = []
    monkeypatch.setitem(sys.modules, "uvicorn", types.SimpleNamespace(run=lambda *a, **k: started.append(k)))
    with socket.socket() as other:
        other.bind(("127.0.0.1", 0))
        other.listen()
        assert run_backend.main("127.0.0.1", other.getsockname()[1], tmp_path / "backend.log") == 1
    assert started == []
    assert "already in use" in capsys.readouterr().out


def test_the_server_starts_and_writes_its_log_to_a_file(monkeypatch, tmp_path):
    started = []

    def run(app, **options):
        started.append((app, options["host"], options["port"]))
        import logging
        logging.getLogger("auto-comic-translator").info("hello from the server")

    monkeypatch.setitem(sys.modules, "uvicorn", types.SimpleNamespace(run=run))
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    log = tmp_path / "data" / "backend.log"

    assert run_backend.main("127.0.0.1", port, log) == 0

    assert started == [("backend.main:app", "127.0.0.1", port)]
    assert "hello from the server" in log.read_text(encoding="utf-8")


# --- layout ------------------------------------------------------------------------------

def test_python_lives_in_the_backend_package_and_its_tests():
    tracked_roots = {"backend", "tests"}
    found = {
        path.relative_to(ROOT).parts[0]
        for path in ROOT.rglob("*.py")
        if path.relative_to(ROOT).parts[0] not in {".venv", "data", "models", "dist"}
    }
    assert found == tracked_roots


def test_every_module_the_windows_scripts_start_exists():
    import importlib.util
    import re

    for script in (ROOT / "scripts").glob("*.ps1"):
        text = script.read_text(encoding="ascii")
        for module in re.findall(r"(?:-m |'-m', ')(backend[\w.]*)", text):
            assert importlib.util.find_spec(module), f"{script.name}: {module}"


# --- packaging --------------------------------------------------------------------------

def test_the_extension_zip_loads_as_unpacked(tmp_path):
    version = json.loads((ROOT / "extension" / "manifest.json").read_text(encoding="utf-8"))["version"]

    archive = build_release.build(tmp_path)

    assert archive.name == f"auto-comic-translator-extension-{version}.zip"
    with zipfile.ZipFile(archive) as bundle:
        names = set(bundle.namelist())
    on_disk = {
        p.relative_to(ROOT / "extension").as_posix()
        for p in (ROOT / "extension").rglob("*") if p.is_file()
    }
    assert "manifest.json" in names
    assert names == on_disk


def test_windows_scripts_keep_windows_line_endings_in_downloads():
    attributes = (ROOT / ".gitattributes").read_text(encoding="utf-8")
    assert "*.bat text eol=crlf" in attributes
    assert "*.ps1 text eol=crlf" in attributes


def test_windows_scripts_exist_and_are_plain_ascii():
    # Windows PowerShell 5.1 reads a script without a byte order mark in the local code page.
    names = ["setup.bat", "start-backend.bat", "uninstall.bat",
             "scripts/setup.ps1", "scripts/start-backend.ps1", "scripts/uninstall.ps1"]
    for name in names:
        (ROOT / name).read_bytes().decode("ascii")


def test_the_server_only_listens_on_this_computer_by_default():
    assert config.HOST == "127.0.0.1" or os.environ.get("ACT_HOST")


@pytest.mark.parametrize("name", [
    "README.md", "CONTRIBUTING.md", "CHANGELOG.md", "HANDOFF.md", "THIRD_PARTY_LICENSES.md",
    "docs/README.md", "docs/INSTALL.md", "docs/TROUBLESHOOTING.md", "docs/PRIVACY.md",
    "docs/SETUP_DETAILS.md", "docs/API.md", "docs/development/ROADMAP.md",
    "docs/development/BRIEF.md", "docs/development/ENGINEERING_LOG.md",
    "docs/development/PERFORMANCE.md", "docs/development/TRANSLATION_MODELS.md",
    "tests/manual/README.md",
])
def test_release_documents_exist_and_their_local_links_work(name):
    import re

    document = ROOT / name
    for target in re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", document.read_text(encoding="utf-8")):
        if not target.startswith(("http:", "https:", "mailto:")):
            assert (document.parent / target).exists(), f"{name}: {target}"


def test_the_users_own_pages_are_never_committed():
    rules = (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
    assert "/samples/*" in rules and "!/samples/README.md" in rules
    assert (ROOT / "samples" / "README.md").is_file()


def test_the_redistributed_comic_art_is_credited():
    comics = ROOT / "tests" / "manual" / "comics"
    credits = (comics / "CREDITS.md").read_text(encoding="utf-8")
    assert "David Revoy" in credits and "CC BY 4.0" in credits
    notices = (ROOT / "THIRD_PARTY_LICENSES.md").read_text(encoding="utf-8")
    assert "Pepper&Carrot" in notices
    for language in ("japanese", "korean", "chinese"):
        assert list((comics / language).glob("*.jpg"))
