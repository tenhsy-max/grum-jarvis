"""`ultron serve` loads jarvis.env (non-secret settings) and refuses plaintext secrets."""

import importlib
import os

from ultron.core import paths


def _load():
    return importlib.import_module("ultron.cli.serve")._load_cloud_env()


def test_serve_reads_jarvis_env_and_ignores_secret_names(monkeypatch, tmp_path):
    monkeypatch.setattr(paths, "get_config_dir", lambda: tmp_path)
    (tmp_path / "jarvis.env").write_text(
        "# c\nZZ_NEW=a=b\nZZ_SET=file\nZZ_EMPTY=\nZZ_DOUBLE=\"abc\"\nZZ_SINGLE='d e'\n"
        "ZZ_API_KEY=leak\nZZ_TOKEN=leak\nZZ_PASSWORD=leak\nZZ_SECRET=leak\n"
    )
    monkeypatch.setenv("ZZ_SET", "shell")
    monkeypatch.delenv("ZZ_NEW", raising=False)
    for name in ("ZZ_DOUBLE", "ZZ_SINGLE", "ZZ_API_KEY", "ZZ_TOKEN", "ZZ_PASSWORD", "ZZ_SECRET"):
        monkeypatch.delenv(name, raising=False)
    _load()
    assert os.environ["ZZ_NEW"] == "a=b" and os.environ["ZZ_SET"] == "shell"
    assert "ZZ_EMPTY" not in os.environ
    assert os.environ["ZZ_DOUBLE"] == "abc" and os.environ["ZZ_SINGLE"] == "d e"
    for name in ("ZZ_API_KEY", "ZZ_TOKEN", "ZZ_PASSWORD", "ZZ_SECRET"):
        assert name not in os.environ
    for name in ("ZZ_DOUBLE", "ZZ_SINGLE", "ZZ_NEW"):
        monkeypatch.delenv(name, raising=False)


def test_plaintext_cloud_keys_env_is_ignored_by_default(monkeypatch, tmp_path):
    monkeypatch.setattr(paths, "get_config_dir", lambda: tmp_path)
    monkeypatch.delenv("ULTRON_ALLOW_KEY_FILE", raising=False)
    (tmp_path / "cloud-keys.env").write_text("ZZ_LEGACY_KEY=old\nZZ_LEGACY=1\n")
    monkeypatch.delenv("ZZ_LEGACY_KEY", raising=False)
    monkeypatch.delenv("ZZ_LEGACY", raising=False)
    _load()
    assert "ZZ_LEGACY_KEY" not in os.environ
    assert "ZZ_LEGACY" not in os.environ


def test_cloud_keys_env_is_read_only_with_explicit_opt_in(monkeypatch, tmp_path):
    monkeypatch.setattr(paths, "get_config_dir", lambda: tmp_path)
    monkeypatch.setenv("ULTRON_ALLOW_KEY_FILE", "1")
    (tmp_path / "cloud-keys.env").write_text("ZZ_LEGACY_KEY=old\n")
    monkeypatch.delenv("ZZ_LEGACY_KEY", raising=False)
    _load()
    assert os.environ["ZZ_LEGACY_KEY"] == "old"
    monkeypatch.delenv("ZZ_LEGACY_KEY", raising=False)
