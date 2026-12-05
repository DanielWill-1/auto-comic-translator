"""The promises of the Docker files, read as text. Docker is not needed and nothing is built."""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def read(name):
    return (ROOT / name).read_text(encoding="utf-8")


def rules(name):
    """The lines of a file without its blank lines and comments."""
    lines = (line.rstrip() for line in read(name).splitlines())
    return [line for line in lines if line and not line.lstrip().startswith("#")]


def services():
    """compose.yaml's services: name -> the text of its block."""
    block = read("compose.yaml").split("\nservices:\n", 1)[1].split("\nvolumes:\n", 1)[0]
    parts = re.split(r"^  (\w+):\n", block, flags=re.MULTILINE)
    return dict(zip(parts[1::2], parts[2::2]))


# --- compose ------------------------------------------------------------------------------

def test_every_published_port_is_for_this_computer_only():
    published = [line for line in rules("compose.yaml") if line.lstrip().startswith("ports:")]
    assert len(published) == 2
    for line in published:
        assert re.fullmatch(r'\s+ports: \["127\.0\.0\.1:(\d+):\1"\]', line), line


def test_the_running_server_is_offline_for_the_model_libraries():
    server = services()["server"]
    assert 'HF_HUB_OFFLINE: "1"' in server
    assert 'TRANSFORMERS_OFFLINE: "1"' in server


def test_only_setup_downloads_models():
    downloading = [name for name, text in services().items() if "backend.install.download" in text]
    assert downloading == ["setup"]
    assert "backend.install" not in read("Dockerfile")


def test_a_plain_up_starts_the_server_alone_and_never_by_itself():
    found = services()
    assert set(found) == {"server", "setup", "testpage"}
    assert "profiles:" not in found["server"]
    assert 'profiles: ["setup"]' in found["setup"]
    assert 'profiles: ["testpage"]' in found["testpage"]
    assert not any(line.lstrip().startswith("restart:") for line in rules("compose.yaml"))


def test_the_image_is_built_here_and_never_pulled():
    assert "  pull_policy: never" in rules("compose.yaml")


def test_models_and_data_are_kept_in_volumes():
    for name in ("server", "setup"):
        assert "volumes: [models:/app/models, data:/app/data]" in services()[name]
    assert "PADDLE_PDX_CACHE_HOME=/app/models/paddlex" in read("Dockerfile")


# --- image --------------------------------------------------------------------------------

def test_pytorch_comes_from_the_cpu_index_at_the_pinned_version():
    pinned = re.search(r"^torch==(\S+)$", read("requirements.txt"), re.MULTILINE).group(1)
    assert (
        f"pip install torch=={pinned} --index-url https://download.pytorch.org/whl/cpu"
        in read("Dockerfile")
    )


def test_the_server_does_not_run_as_root():
    users = [line.split()[1] for line in rules("Dockerfile") if line.startswith("USER ")]
    assert users and users[-1] not in ("root", "0")


def test_only_the_program_can_enter_the_image():
    # An allow list: downloaded models, the cache and the user's own pages stay out.
    assert rules(".dockerignore") == ["*", "!requirements.txt", "!backend", "**/__pycache__"]
    copied = [line for line in rules("Dockerfile") if line.startswith(("COPY ", "ADD "))]
    assert copied == ["COPY requirements.txt .", "COPY backend/ backend/"]


@pytest.mark.parametrize("name", ["Dockerfile", "compose.yaml", ".dockerignore"])
def test_container_files_keep_linux_line_endings(name):
    assert f"{name} text eol=lf" in read(".gitattributes").splitlines()
    assert b"\r\n" not in (ROOT / name).read_bytes()
