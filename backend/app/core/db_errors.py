from sqlalchemy.exc import IntegrityError


def is_unique_conflict(error: IntegrityError, constraint: str, sqlite_columns: str) -> bool:
    """재시도할 UNIQUE 충돌만 식별하고 다른 DB 오류는 숨기지 않는다."""
    name = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
    return name == constraint or str(error.orig) == f"UNIQUE constraint failed: {sqlite_columns}"
