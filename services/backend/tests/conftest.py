import os
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from neksora_backend.auth import current_user
from neksora_backend.db import connection
from neksora_backend.config import Settings, get_settings
from neksora_backend.main import app


@pytest.fixture(scope="session")
def pool():
    url = os.environ.get("BACKEND_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set BACKEND_TEST_DATABASE_URL to a disposable neksora_backend_test database")
    if conninfo_to_dict(url).get("dbname") != "neksora_backend_test":
        pytest.fail("Integration tests require a database named neksora_backend_test")
    with psycopg.connect(url, autocommit=True) as db:
        db.execute("DROP SCHEMA IF EXISTS neksora_identity CASCADE")
        db.execute("DROP SCHEMA IF EXISTS neksora_backend CASCADE")
        db.execute("DROP SCHEMA IF EXISTS neksora_ingestion CASCADE")
        migrations = Path(__file__).resolve().parents[3] / "databases/postgres/migrations"
        for migration in sorted(migrations.glob("*.sql")):
            db.execute(migration.read_text())
    with ConnectionPool(url, kwargs={"row_factory": dict_row}) as pool:
        yield pool


@pytest.fixture
def client(pool):
    with pool.connection() as db:
        db.execute("TRUNCATE neksora_ingestion.organizations CASCADE")

    def test_connection():
        with pool.connection() as db:
            yield db

    app.dependency_overrides[get_settings] = lambda: Settings(
        database_url=pool.conninfo,
        clerk_issuer="https://test.clerk.accounts.dev",
        authorized_parties=["http://localhost:3001"],
    )
    app.dependency_overrides[connection] = test_connection
    app.dependency_overrides[current_user] = lambda: "user_owner"
    # No lifespan needed: dependency uses this disposable test pool only.
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def organization(client):
    response = client.post("/v1/organizations", json={"name": "Acme"})
    assert response.status_code == 201
    return response.json()["id"]


@pytest.fixture
def project_path(client, organization):
    path = f"/v1/organizations/{organization}/projects"
    result = client.post(path, json={"name": "Website", "allowed_origins": ["https://example.com"]})
    assert result.status_code == 201
    return f"{path}/{result.json()['id']}"
