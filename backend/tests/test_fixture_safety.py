import pytest

from app.core.config import AppSettings
from tests.helpers import maintenance_database_url, server_env


@pytest.mark.parametrize("parameter", ["database", "dbname", "dsn"])
def test_database_override_cannot_bypass_disposable_database(parameter):
    with pytest.raises(pytest.UsageError, match="URL path"):
        maintenance_database_url(
            f"postgresql+asyncpg://role@localhost/postgres?{parameter}=unexpected"
        )


def test_subprocess_env_ignores_inherited_database_url_case_variants(monkeypatch):
    monkeypatch.setenv("database_url", "postgresql+asyncpg://role@localhost/unexpected")
    dsn = "postgresql+asyncpg://role@localhost/twiggy_test_scratch"
    settings = AppSettings(
        _env_file=None, database_url=dsn, jwt_secret="test-only-" * 4
    )

    env = server_env(settings)
    assert {k: v for k, v in env.items() if k.casefold() == "database_url"} == {
        "DATABASE_URL": dsn
    }
