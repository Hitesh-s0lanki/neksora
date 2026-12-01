from fastapi import Request


def connection(request: Request):
    # One transaction per request; authorization and writes share its locks.
    with request.app.state.pool.connection() as conn:
        yield conn
        actor = getattr(request.state, "user_id", None)
        if actor and request.method in ("POST", "PUT", "PATCH", "DELETE"):
            params = request.path_params
            conn.execute(
                """INSERT INTO neksora_backend.audit_records
                (organization_id,actor_user_id,action,resource_path) VALUES (%s,%s,%s,%s)""",
                (
                    params.get("organization_id")
                    or getattr(request.state, "audit_organization_id", None),
                    actor,
                    request.method,
                    request.url.path,
                ),
            )
