import pytest
from pydantic import ValidationError

from neksora_backend.schemas import ProjectWrite


def test_project_origins_normalize_trailing_slashes_and_duplicates():
    project = ProjectWrite(name="Website", allowed_origins=[
        " https://example.com/ ", "https://example.com", "http://localhost:3000///",
    ])
    assert project.allowed_origins == ["https://example.com", "http://localhost:3000"]


@pytest.mark.parametrize("origin", [
    "https://example.com/path/", "https://example.com/?token=value",
    "https://user:password@example.com/", "https://example.com:bad/", "*",
])
def test_project_origins_still_reject_invalid_urls(origin):
    with pytest.raises(ValidationError):
        ProjectWrite(name="Website", allowed_origins=[origin])
