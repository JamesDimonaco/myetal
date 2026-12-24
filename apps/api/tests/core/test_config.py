"""List settings must load however they reach us. A failure here stops the API
from starting."""

import pytest

from myetal_api.core.config import Settings


@pytest.mark.parametrize("name", ["CORS_ORIGINS", "ADMIN_EMAILS"])
@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("", []),
        ("a@x.com", ["a@x.com"]),
        ("a@x.com, b@x.com", ["a@x.com", "b@x.com"]),
        ('"a@x.com,b@x.com"', ["a@x.com", "b@x.com"]),
        ('["a@x.com", "b@x.com"]', ["a@x.com", "b@x.com"]),
    ],
)
def test_list_settings_accept_every_documented_form(
    monkeypatch: pytest.MonkeyPatch, tmp_path, name: str, raw: str, expected: list[str]
) -> None:
    monkeypatch.setenv(name, raw)
    assert getattr(Settings(_env_file=None), name.lower()) == expected

    monkeypatch.delenv(name)
    env_file = tmp_path / ".env"
    env_file.write_text(f"{name}={raw}\n")
    assert getattr(Settings(_env_file=env_file), name.lower()) == expected
