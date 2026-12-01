"""Compute bounded aggregate evidence and eligible actions before calling an LLM."""

from datetime import UTC, datetime

from ..analytics import EVENT_WINDOW, ClickHouse, Scope, Window, acquisition, execute
from .models import Finding, MarketingSettings, Period
from .periods import comparison_period

MIN_SESSIONS = 30  # Eligibility threshold, NOT a statistical significance test.
MAX_SEGMENTS = 20
METRICS = """count() AS events, countIf(type='page') AS pageviews,
    uniqExact(session_id) AS sessions,
    uniqExactIf(session_id, type='track' AND has({conversion_events:Array(String)}, name))
        AS converted_sessions,
    countIf(type='track' AND has({conversion_events:Array(String)}, name)) AS conversion_events"""


def snapshot(store: ClickHouse, scope: Scope, period: Period, settings: MarketingSettings) -> dict:
    previous = comparison_period(period)

    def read(window_period, group=None):
        window = Window(
            start=window_period.start,
            end=window_period.end,
            environment=scope.environment,
            timezone=period.timezone,
        )
        # Typed ClickHouse Array(String) parameters use a SQL-style array literal.
        goals = (
            "["
            + ",".join(
                "'" + name.replace("\\", "\\\\").replace("'", "\\'") + "'"
                for name in settings.conversion_events
            )
            + "]"
        )
        sql = f"SELECT {METRICS} FROM analytics_events WHERE {EVENT_WINDOW}"
        if group:
            expressions = ", ".join(f"{expression} AS {key}" for key, expression in group.items())
            sql = (
                f"SELECT {expressions}, {METRICS} FROM analytics_events WHERE {EVENT_WINDOW} "
                f"GROUP BY {', '.join(group)} ORDER BY sessions DESC LIMIT {MAX_SEGMENTS + 1}"
            )
        return execute(store, scope, window, sql, conversion_events=goals).data

    current = read(period)[0]
    prior = read(previous)[0]
    campaigns = read(
        period,
        {
            key: acquisition("utm_" + key)
            for key in ("source", "medium", "campaign", "term", "content")
        },
    )
    landing = read(
        period,
        {"landing_page": "cutQueryString(JSONExtractString(context, 'session', 'landing_page'))"},
    )
    events = execute(
        store,
        scope,
        Window(start=period.start, end=period.end, environment=scope.environment),
        f"SELECT name, count() AS events FROM analytics_events WHERE {EVENT_WINDOW} "
        f"AND type='track' GROUP BY name ORDER BY events DESC LIMIT {MAX_SEGMENTS + 1}",
    ).data
    return {
        "period": period.model_dump(mode="json"),
        "comparison_period": previous.model_dump(mode="json"),
        "collected_at": datetime.now(UTC).isoformat(),
        "conversion_event_names": settings.conversion_events,
        "current": current,
        "previous": prior,
        "campaigns": campaigns[:MAX_SEGMENTS],
        "landing_pages": landing[:MAX_SEGMENTS],
        "events": events[:MAX_SEGMENTS],
        "truncated": len(campaigns) > MAX_SEGMENTS
        or len(landing) > MAX_SEGMENTS
        or len(events) > MAX_SEGMENTS,
        "definitions": {
            "sessions": "Distinct session IDs with an event inside the reporting window",
            "converted_sessions": "Distinct sessions with a configured track event inside the window",
            "conversion_rate": "Converted sessions / sessions; not a person or funnel conversion rate",
            "utm": "SDK session campaign values, with event campaign fallback; not causal attribution",
            "comparison": "Previous calendar day/week/month; unequal months use per-day traffic",
        },
        "limitations": [
            "Only retained, processed events at collection time are included; late arrivals may be absent.",
            "Source data may be incomplete. This report does not establish tracking coverage.",
            "Segment session counts can overlap and must not be added to obtain overall totals.",
            "No spend, revenue, ROI, causality or statistical significance is inferred.",
        ],
    }


def build_findings(data: dict) -> list[Finding]:
    current, previous = data["current"], data["previous"]
    if current["sessions"] < MIN_SESSIONS:
        return []
    findings = []

    def add(category, observation, evidence, actions):
        findings.append(
            Finding(
                id=f"finding-{len(findings) + 1}",
                category=category,
                observation=observation,
                evidence=evidence,
                action_ids=actions,
            )
        )

    add(
        "traffic",
        f"The reporting period contains {current['sessions']} sessions, "
        f"{current['pageviews']} pageviews and {current['events']} events.",
        {"current": current},
        ["traffic_review"],
    )
    if previous["sessions"] >= MIN_SESSIONS:
        from datetime import datetime

        def days(period):
            # Calendar days rather than elapsed hours, including DST transitions.
            from zoneinfo import ZoneInfo

            tz = ZoneInfo(period["timezone"])
            return (
                datetime.fromisoformat(period["end"]).astimezone(tz).date()
                - datetime.fromisoformat(period["start"]).astimezone(tz).date()
            ).days

        current_daily = current["sessions"] / days(data["period"])
        previous_daily = previous["sessions"] / days(data["comparison_period"])
        change = (current_daily / previous_daily - 1) * 100
        if abs(change) >= 15:
            add(
                "traffic",
                f"Sessions per calendar day changed by {change:+.1f}% "
                "compared with the previous period. This is an observed change, not a cause.",
                {
                    "current_sessions": current["sessions"],
                    "previous_sessions": previous["sessions"],
                    "current_sessions_per_day": current_daily,
                    "previous_sessions_per_day": previous_daily,
                    "change_percent": round(change, 1),
                },
                ["traffic_drop" if change < 0 else "traffic_growth"],
            )

    if not data["conversion_event_names"]:
        add(
            "measurement",
            "No conversion events are configured, so conversion performance cannot be evaluated.",
            {"configured_conversion_events": []},
            ["configure_goals"],
        )
    else:
        rate = current["converted_sessions"] / current["sessions"] * 100
        add(
            "conversion",
            f"{current['converted_sessions']} of {current['sessions']} sessions "
            f"contained a configured conversion event ({rate:.1f}%).",
            {**current, "rate_percent": round(rate, 1), "goals": data["conversion_event_names"]},
            ["conversion_review"],
        )

    for row in data["campaigns"]:
        if row["sessions"] < MIN_SESSIONS:
            continue
        if not row["source"] or not row["medium"] or not row["campaign"]:
            add(
                "utm",
                f"A campaign group with incomplete UTM tags contains {row['sessions']} "
                "sessions. This group may include direct or organic traffic.",
                row,
                ["utm_audit"],
            )
        elif data["conversion_event_names"]:
            # Neutral label: untrusted campaign strings stay in evidence, never in instructions.
            rate = row["converted_sessions"] / row["sessions"] * 100
            overall = current["converted_sessions"] / current["sessions"] * 100
            add(
                "utm",
                f"A tagged campaign group recorded {row['converted_sessions']} converted "
                f"sessions out of {row['sessions']} ({rate:.1f}%), compared with {overall:.1f}% "
                "overall. Differences are descriptive and may reflect audience mix.",
                {**row, "rate_percent": round(rate, 1), "overall_rate_percent": round(overall, 1)},
                ["campaign_test"],
            )
        if len(findings) >= 10:
            break
    if data["conversion_event_names"]:
        for row in data["landing_pages"]:
            if row["landing_page"] and row["sessions"] >= MIN_SESSIONS:
                add(
                    "landing_page",
                    f"A landing-page group recorded {row['converted_sessions']} "
                    f"converted sessions from {row['sessions']} sessions.",
                    row,
                    ["landing_test"],
                )
                break
    if data["events"]:
        row = data["events"][0]
        add(
            "events",
            f"The most frequent tracked event in this period occurred {row['events']} "
            "times. Event frequency alone does not establish conversion intent.",
            row,
            ["event_review"],
        )
    return findings


# The suggestion agent chooses a strategy; the server owns measured statements and
# the wording of next steps, so arbitrary LLM claims never become report facts.
ACTIONS = {
    "event_review": (
        "Connect tracked behavior to your next campaign",
        [
            "Review whether this tracked event reflects interest, intent or a completed outcome.",
            "Use that behavior to choose a clearer call to action for your next campaign test.",
            "Verify your conversion event configuration before measuring the result.",
        ],
    ),
    "traffic_review": (
        "Review your busiest traffic",
        [
            "Check the campaign and landing-page groups behind this traffic.",
            "Choose one high-traffic entry point and test a clearer next action.",
            "Use the same reporting window to review sessions and configured conversions.",
        ],
    ),
    "traffic_drop": (
        "Investigate the traffic decline",
        [
            "Check whether campaigns paused or tracking changed during this period.",
            "Review UTM traffic and landing pages to locate the affected channel.",
            "Confirm the change persists before adjusting a campaign.",
        ],
    ),
    "traffic_growth": (
        "Understand the traffic increase",
        [
            "Review which tagged campaigns and landing pages contributed traffic.",
            "Check conversion performance before repeating a promotion.",
            "Test a similar message with a small audience and compare the results.",
        ],
    ),
    "configure_goals": (
        "Define what a conversion means",
        [
            "Choose tracked events that represent a signup, lead or completed purchase for your business.",
            "Save their exact event names in recommendation settings.",
            "Verify those events before using conversion results to guide campaigns.",
        ],
    ),
    "conversion_review": (
        "Review the conversion journey",
        [
            "Check the configured conversion events against your intended business outcome.",
            "Review the landing page and call to action visitors see before converting.",
            "Test one change and compare session conversion rates in a later complete period.",
        ],
    ),
    "utm_audit": (
        "Make campaign tracking easier to compare",
        [
            "Audit links you control for consistent utm_source, utm_medium and utm_campaign values.",
            "Add utm_content for creative variants and utm_term where it describes your targeting.",
            "Keep direct and organic visits separate; missing tags alone do not prove a tracking error.",
        ],
    ),
    "campaign_test": (
        "Test the campaign message and destination",
        [
            "Review the audience, message and landing page for this exact UTM group.",
            "Test one creative or call-to-action change while keeping UTM tags consistent.",
            "Compare converted sessions and session volume before changing spend; cost data is unavailable.",
        ],
    ),
    "landing_test": (
        "Test a clearer landing-page next step",
        [
            "Review this landing page for a clear promise and a visible call to action.",
            "Test one improvement to the message or form.",
            "Measure configured conversion events and session volume without assuming the page caused the result.",
        ],
    ),
}
