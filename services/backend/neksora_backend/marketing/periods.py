from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from .models import Period


def due_periods(now: datetime, timezone: str) -> list[Period]:
    """At/after local 06:00, analyze only closed calendar periods.

    Sunday uses Sunday–Saturday so all seven days are complete. The first
    morning of a month adds the entire previous calendar month, including its
    last evening. Missing cron ticks catch up during the same local day.
    """
    if now.tzinfo is None:
        raise ValueError("Scheduler time must be timezone-aware")
    local = now.astimezone(ZoneInfo(timezone))
    if local.hour < 6:
        return []
    midnight = datetime.combine(local.date(), time.min, tzinfo=local.tzinfo)
    weekly = local.weekday() == 6
    periods = [
        Period(
            kind="weekly" if weekly else "daily",
            start=(midnight - timedelta(days=7 if weekly else 1)).astimezone(UTC),
            end=midnight.astimezone(UTC),
            timezone=timezone,
        )
    ]
    if local.day == 1:
        end = midnight
        last_month = (end.date() - timedelta(days=1)).replace(day=1)
        start = datetime.combine(last_month, time.min, tzinfo=local.tzinfo)
        periods.append(
            Period(
                kind="monthly",
                start=start.astimezone(UTC),
                end=end.astimezone(UTC),
                timezone=timezone,
            )
        )
    return periods


def comparison_period(period: Period) -> Period:
    tz = ZoneInfo(period.timezone)
    end = period.start.astimezone(tz)
    if period.kind == "monthly":
        start = datetime.combine(
            (end.date() - timedelta(days=1)).replace(day=1), time.min, tzinfo=tz
        )
    else:
        start = end - timedelta(days=7 if period.kind == "weekly" else 1)
    return period.model_copy(update={"start": start.astimezone(UTC), "end": end.astimezone(UTC)})
