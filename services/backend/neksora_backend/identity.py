"""Event inspection projections. Canonical event values always win over custom keys."""

import json
import re
from urllib.parse import urlsplit

SENSITIVE = re.compile(r"email|password|passwd|secret|token|authorization|cookie|phone|card|cvv|ssn", re.I)


def safe_properties(value):
    if isinstance(value, dict):
        return {k: "[REDACTED]" if SENSITIVE.search(k) else safe_properties(v) for k, v in value.items()}
    if isinstance(value, list):
        return [safe_properties(v) for v in value]
    return value


def inspect_event(row):
    event = dict(row)
    context = json.loads(event.pop("context", "{}"))
    properties = json.loads(event.pop("properties", "{}"))
    system = {"$event_id": event["event_id"], "$is_identified": bool(event.get("user_id"))}
    if event.get("session_id"):
        system["$session_id"] = event["session_id"]
    if event.get("anonymous_id"):
        system["$device_id"] = event["anonymous_id"]
    if event.get("user_id"):
        system["$user_id"] = event["user_id"]
    if event.get("customer_id"):
        system["$customer_id"] = event["customer_id"]
    if event.get("user_id") or event.get("anonymous_id"):
        system["distinct_id"] = "user:" + event["user_id"] if event.get("user_id") else "visitor:" + event["anonymous_id"]
    sources = {
        "$session_number": ("session", "number"),
        "$session_started_at": ("session", "started_at"),
        "$current_url": ("page", "url"), "$referrer": ("page", "referrer"),
        "$browser": ("device", "browser"), "$browser_version": ("device", "browser_version"),
        "$os": ("device", "os"), "$os_version": ("device", "os_version"),
        "$device_type": ("device", "type"),
    }
    for prop, (group, key) in sources.items():
        value = context.get(group, {}).get(key)
        if value is not None:
            system[prop] = value
    for key in ("timezone", "timezone_offset_minutes", "window_id"):
        if key in context:
            system["$" + key] = context[key]
    if "$current_url" in system:
        system["$pathname"] = urlsplit(system["$current_url"]).path
    for key in ("utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"):
        if key in context.get("campaign", {}):
            system[key] = context["campaign"][key]
    return {"event": event, "system_properties": system, "properties": safe_properties(properties)}
