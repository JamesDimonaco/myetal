"""One signed-in user must not be able to touch another user's collection."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from myetal_api.schemas.share import ShareCreate, ShareItemCreate
from myetal_api.services import share as share_service
from tests.conftest import auth_headers, make_user

PDF = {"filename": "p.pdf", "mime_type": "application/pdf", "size_bytes": 1}
RECORD = {"file_key": "pending/x.pdf", "copyright_ack": True, "title": "Mine now"}


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "", None),
        ("GET", "/analytics", None),
        ("PATCH", "", {"name": "Mine now", "items": []}),
        ("DELETE", "", None),
        ("POST", "/publish", None),
        ("DELETE", "/publish", None),
        ("POST", "/items/upload-url", PDF),
        ("POST", "/items/record-pdf-upload", RECORD),
    ],
)
async def test_another_users_share_is_not_found(
    db_session: AsyncSession,
    api_client: TestClient,
    method: str,
    path: str,
    body: dict[str, object] | None,
) -> None:
    owner = await make_user(db_session, email="owner@example.com", name="Owner")
    other = await make_user(db_session, email="other@example.com", name="Other")
    share = await share_service.create_share(
        db_session, owner.id, ShareCreate(name="Original", items=[ShareItemCreate(title="Paper")])
    )
    await share_service.publish_share(db_session, share)
    url = f"/shares/{share.id}"
    before = api_client.get(url, headers=auth_headers(owner)).json()

    r = api_client.request(method, url + path, json=body, headers=auth_headers(other))

    assert r.status_code == 404
    assert r.json() == {"detail": "share not found"}
    assert api_client.get(url, headers=auth_headers(owner)).json() == before
