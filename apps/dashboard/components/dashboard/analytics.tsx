"use client";

import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ChevronDown,
  Check,
  Plus,
  Settings2,
} from "lucide-react";
import {
  api,
  type Project,
  type Overview,
  type AnalyticsResult,
  type AnalyticsRow,
  type CollectionStatus,
  type PrivacyJob,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu } from "radix-ui";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableCell,
  TableHead,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Confirm, Empty, MutationError } from "./shared";
import { LiveEvents } from "./live-events";
import { Installation } from "./installation";
import { UsersDirectory } from "./users";
import { TrafficChart } from "./traffic-chart";
import { MarketingRecommendations } from "./marketing-recommendations";

const selectClass =
  "h-10 min-w-0 rounded-md border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const number = (value: unknown) => Number(value ?? 0).toLocaleString();
const today = () => new Date().toISOString().slice(0, 10);
const before = (days: number) =>
  new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const labels: Record<string, string> = {
  events: "Events",
  pageviews: "Pageviews",
  unique_users: "Unique users",
  sessions: "Sessions",
  bounce_rate: "Bounce rate",
  engagement_time_msec: "Engagement",
  url: "Page",
  bucket: "Time",
  source: "Source",
  medium: "Medium",
  referrer: "Referrer",
  campaign: "Campaign",
  term: "Term",
  content: "Content",
  device_type: "Device",
  browser: "Browser",
  os: "OS",
  country_code: "Country",
  region: "Region",
  city: "City",
  session_id: "Session",
  first_event_at: "Started",
  last_event_at: "Last event",
  duration_msec: "Duration (ms)",
  person_id: "Person",
  landing_page: "Landing page",
  timezone: "Timezone",
  timestamp: "Event time",
  received_at: "Received",
  type: "Type",
  name: "Event name",
  event_id: "Event ID",
};

export const analyticsViews = [
  { id: "reports", label: "Reports" },
  { id: "events", label: "Live events" },
  { id: "users", label: "Users" },
  { id: "install", label: "Install & verify" },
  { id: "privacy", label: "Data privacy" },
] as const;
export type AnalyticsView = (typeof analyticsViews)[number]["id"];

export function AnalyticsNavigation({
  view,
  onChange,
  canWrite,
  mobile = false,
}: {
  view: AnalyticsView;
  onChange: (view: AnalyticsView) => void;
  canWrite: boolean;
  mobile?: boolean;
}) {
  return (
    <ul
      aria-label="Analytics navigation"
      className={
        mobile
          ? "grid grid-cols-2 gap-1 border-s ps-3"
          : "ms-5 my-1 grid gap-0.5 border-s ps-2"
      }
    >
      {analyticsViews
        .filter((item) => item.id !== "privacy" || canWrite)
        .map((item) => (
        <li key={item.id}>
          <button
            className="nav-item min-h-8 py-1.5"
            aria-current={view === item.id ? "page" : undefined}
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function ProjectSwitcher({
  projects,
  projectId,
  onChange,
  onCreateProject,
  onManageProjects,
  disabled,
}: {
  projects: Project[];
  projectId: string;
  onChange: (id: string) => void;
  onCreateProject: () => void;
  onManageProjects: () => void;
  disabled?: boolean;
}) {
  const openingDialog = useRef(false);
  const project = projects.find((item) => item.id === projectId);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          aria-label="Project"
          variant="outline"
          disabled={disabled}
          className="h-9 min-h-9! w-full min-w-0 justify-between gap-2 font-normal sm:w-56"
        >
          <span className="truncate">
            {project ? `${project.name} · ${project.environment}` : "Select project"}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] w-[var(--radix-dropdown-menu-trigger-width)] min-w-56 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
          onCloseAutoFocus={(event) => {
            if (openingDialog.current) {
              event.preventDefault();
              openingDialog.current = false;
            }
          }}
        >
          <DropdownMenu.RadioGroup value={projectId} onValueChange={onChange} aria-label="Projects">
            {projects.map((item) => (
              <DropdownMenu.RadioItem
                key={item.id}
                value={item.id}
                className="relative flex cursor-pointer items-center gap-2 rounded-md py-2 pe-3 ps-8 text-sm outline-none focus:bg-accent focus:text-accent-foreground"
              >
                <DropdownMenu.ItemIndicator className="absolute start-2">
                  <Check className="size-4" aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
                <span className="min-w-0 break-words">{item.name} · {item.environment}</span>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          {projects.length > 0 && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
          {projects.length > 0 && (
            <DropdownMenu.Item
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground"
              onSelect={onManageProjects}
            >
              <Settings2 className="size-4" aria-hidden="true" />
              Manage projects
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item
            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground"
            onSelect={() => {
              openingDialog.current = true;
              onCreateProject();
            }}
          >
            <Plus className="size-4" aria-hidden="true" />
            Create project
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function AnalyticsWorkspace({
  projects,
  projectId,
  view,
  base,
  canWrite,
  isOwner = false,
  onCreateProject,
  installationKey = "",
  onKeyCreated,
}: {
  projects: Project[];
  projectId: string;
  view: AnalyticsView;
  base: string;
  canWrite: boolean;
  isOwner?: boolean;
  onCreateProject: () => void;
  installationKey?: string;
  onKeyCreated?: (key: string) => void;
}) {
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  if (!project)
    return (
      <Empty
        icon={Activity}
        title="Start with your first project"
        description="Create a project to connect your website and view its analytics."
      >
        <Button onClick={onCreateProject}>Create project</Button>
      </Empty>
    );
  return (
    <ProjectAnalytics
      key={`${base}:${project.id}:${project.environment}`}
      project={project}
      path={`${base}/${project.id}`}
      view={view}
      canWrite={canWrite}
      isOwner={isOwner}
      installationKey={installationKey}
      onKeyCreated={onKeyCreated}
    />
  );
}

function ProjectAnalytics({
  project,
  path,
  view,
  canWrite,
  isOwner,
  installationKey,
  onKeyCreated,
}: {
  project: Project;
  path: string;
  view: AnalyticsView;
  canWrite: boolean;
  isOwner: boolean;
  installationKey?: string;
  onKeyCreated?: (key: string) => void;
}) {
  if (view === "users") return <UsersDirectory project={project} path={path} canWrite={canWrite} />;
  if (view === "events") return <LiveEvents key={path} project={project} path={path} canWrite={canWrite} />;
  if (view === "install")
    return <Installation project={project} path={path} canWrite={canWrite} initialKey={installationKey} onKeyCreated={onKeyCreated} />;
  if (view === "privacy" && canWrite)
    return <Privacy path={path} project={project} isOwner={isOwner} />;
  return <TrafficReport project={project} path={path} canWrite={canWrite} />;
}

function TrafficReport({ project, path, canWrite }: { project: Project; path: string; canWrite: boolean }) {
  const [start, setStart] = useState(before(29));
  const [end, setEnd] = useState(today());
  const [timezone, setTimezone] = useState("UTC");
  const [compare, setCompare] = useState(true);
  const [report, setReport] = useState("pages");
  const [country, setCountry] = useState("");
  const [device, setDevice] = useState("");
  const [eventName, setEventName] = useState("");
  const [dimensions, setDimensions] = useState<Record<string, string>>({});
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [trend, setTrend] = useState<AnalyticsRow[]>([]);
  const [rows, setRows] = useState<AnalyticsRow[]>([]);
  const [status, setStatus] = useState<CollectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const query = new URLSearchParams({
    environment: project.environment,
    start: `${start}T00:00:00Z`,
    end: end
      ? new Date(
          new Date(`${end}T00:00:00Z`).getTime() + 86400000,
        ).toISOString()
      : "",
    timezone,
    ...dimensions,
    ...(country ? { country } : {}),
    ...(device ? { device } : {}),
    ...(eventName ? { event_name: eventName } : {}),
  }).toString();
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const read = <T,>(suffix: string) =>
      api<T>(
        `${path}/analytics/${suffix}`,
        "GET",
        undefined,
        controller.signal,
      );
    Promise.all([
      read<Overview>(`overview?${query}&compare=${compare}`),
      read<AnalyticsResult>(`trends?${query}`),
      read<AnalyticsResult>(`${report}?${query}&limit=25&offset=${offset}`),
      read<CollectionStatus>("status"),
    ])
      .then(([summary, series, table, freshness]) => {
        if (!controller.signal.aborted) {
          setOverview(summary);
          setTrend(series.data);
          setRows(table.data);
          setStatus(freshness);
        }
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, query, compare, report, offset, revision]);
  return (
    <div className="space-y-4">
      <MarketingRecommendations key={path} path={path} canWrite={canWrite} />
      <form
        aria-label="Report filters"
        className="@container/report-filters relative flex flex-wrap items-center justify-end gap-2"
        onSubmit={(e) => e.preventDefault()}
        onChange={(e) => {
          if (!e.currentTarget.checkValidity()) return;
          const data = new FormData(e.currentTarget);
          setStart(String(data.get("start")));
          setEnd(String(data.get("end")));
          setTimezone(String(data.get("timezone")));
          setDimensions(Object.fromEntries(["source", "medium", "campaign", "term", "content", "region", "city"].map(key => [key, String(data.get(key) ?? "").trim()]).filter(([, value]) => value)));
          setCountry(String(data.get("country")).trim().toUpperCase());
          setDevice(String(data.get("device")));
          setEventName(String(data.get("event_name")).trim());
          setCompare(data.get("compare") === "on");
          setOffset(0);
          setRevision((v) => v + 1);
        }}
      >
        <div className="grid w-full min-w-0 items-center gap-2 @min-[360px]/report-filters:w-auto @min-[360px]/report-filters:grid-cols-[152px_auto_152px_auto]">
          <Label htmlFor="report-start" className="sr-only">From (UTC)</Label>
          <Input
            id="report-start"
            name="start"
            type="date"
            className="h-9 min-h-9! w-full min-w-0"
            defaultValue={start}
            required
          />
          <span className="hidden text-xs text-muted-foreground @min-[360px]/report-filters:inline" aria-hidden="true">–</span>
          <Label htmlFor="report-end" className="sr-only">Through (UTC)</Label>
          <Input
            id="report-end"
            name="end"
            type="date"
            className="h-9 min-h-9! w-full min-w-0"
            defaultValue={end}
            required
          />
          <span className="hidden text-xs text-muted-foreground @min-[360px]/report-filters:inline">UTC</span>
        </div>
        <details className="static">
          <summary title="More filters" className="relative flex size-9 cursor-pointer list-none items-center justify-center rounded-md border bg-card text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <Settings2 className="size-4" aria-hidden="true" />
            <span className="sr-only">More filters</span>
            {(country || device || eventName || Object.keys(dimensions).length > 0 || timezone !== "UTC" || !compare) && (
              <span className="absolute end-1 top-1 size-1.5 rounded-full bg-primary" aria-label="Filters active" />
            )}
          </summary>
          <div className="absolute end-0 top-full z-20 mt-2 grid w-[min(28rem,calc(100vw-2.5rem))] items-end gap-4 rounded-xl border bg-popover p-4 shadow-lg sm:grid-cols-2">
            <div className="field">
              <Label htmlFor="report-timezone">Chart timezone</Label>
              <select
                id="report-timezone"
                name="timezone"
                className={selectClass}
                defaultValue={timezone}
              >
                {Array.from(
                  new Set([
                    "UTC",
                    "Asia/Kolkata",
                    "America/New_York",
                    "Europe/London",
                  ]),
                ).map((zone) => (
                  <option key={zone}>{zone}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <Label htmlFor="report-country">Country code</Label>
              <Input
                id="report-country"
                name="country"
                maxLength={2}
                placeholder="All countries"
                defaultValue={country}
              />
            </div>
            <div className="field">
              <Label htmlFor="report-device">Device</Label>
              <select
                id="report-device"
                name="device"
                className={selectClass}
                defaultValue={device}
              >
                <option value="">All devices</option>
                <option>desktop</option>
                <option>mobile</option>
                <option>tablet</option>
              </select>
            </div>
            <div className="field">
              <Label htmlFor="report-event">Event name</Label>
              <Input
                id="report-event"
                name="event_name"
                placeholder="All events"
                maxLength={256}
                defaultValue={eventName}
              />
            </div>
            {["source", "medium", "campaign", "term", "content", "region", "city"].map(key => (
              <div className="field" key={key}>
                <Label htmlFor={`report-${key}`}>{["region", "city"].includes(key) ? labels[key] : `UTM ${key}`}</Label>
                <Input id={`report-${key}`} name={key} maxLength={256} defaultValue={dimensions[key] ?? ""} placeholder="All values" />
              </div>
            ))}
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input name="compare" type="checkbox" defaultChecked={compare} />
              Compare previous period
            </label>
          </div>
        </details>
      </form>
      <MutationError error={error} />
      {loading ? (
        <div
          role="status"
          aria-label="Loading reports"
          className="grid gap-4 sm:grid-cols-3"
        >
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <Skeleton key={n} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : (
        !error &&
        overview && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.6fr)]" data-analytics-summary-grid>
              {(
                [
                  "pageviews",
                  "unique_users",
                  "sessions",
                  "events",
                  "engagement_time_msec",
                  "bounce_rate",
                ] as const
              ).map((key) => {
                const current = Number(overview.current[key] ?? 0),
                  previous = Number(overview.previous?.[key] ?? 0);
                const value =
                  key === "bounce_rate"
                    ? `${(current * 100).toFixed(1)}%`
                    : key === "engagement_time_msec"
                      ? `${(current / 1000).toFixed(1)}s`
                      : number(current);
                return (
                  <Card key={key} className="min-w-0 gap-0 py-4 shadow-xs">
                    <CardContent className="px-4 sm:px-5">
                      <p className="text-xs text-muted-foreground">
                        {labels[key]}
                      </p>
                      <p className="my-1.5 break-all text-2xl font-semibold tabular-nums">
                        {value}
                      </p>
                      {overview.previous && (
                        <p className="text-xs text-muted-foreground">
                          {previous
                            ? `${(((current - previous) / previous) * 100).toFixed(1)}% change`
                            : current
                              ? "New activity"
                              : "No change"}{" "}
                          vs. previous period
                        </p>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
              <div className="col-span-full min-w-0 lg:col-start-4 lg:row-start-1 lg:row-span-2">
                <RealtimeReport path={path} query={query} revision={revision} />
              </div>
            </div>
            <TrafficChart rows={trend} start={start} end={end} timezone={timezone} />
            <p className="text-xs text-muted-foreground">
              {status?.last_event_at
                ? `Latest processed event: ${new Date(status.last_event_at).toLocaleString()}.`
                : "No processed events yet."}{" "}
              Data refreshes when you apply filters. Retention: 90 days; older
              comparison periods may be incomplete.
            </p>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="field">
                <Label htmlFor="report-dimension">Breakdown</Label>
                <select
                  id="report-dimension"
                  className={selectClass}
                  value={report}
                  onChange={(e) => {
                    setReport(e.target.value);
                    setOffset(0);
                  }}
                >
                  {[
                    ["pages", "Pages"],
                    ["sources", "Traffic sources"],
                    ["campaigns", "Campaigns"],
                    ["devices", "Devices"],
                    ["geography", "Geography"],
                    ["sessions", "Sessions"],
                    ["event-names", "Event names"],
                  ].map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <Pager offset={offset} count={rows.length} onChange={setOffset} />
            </div>
            <DataTable rows={rows} />
            {report === "geography" && (
              <p className="text-xs text-muted-foreground">
                <a className="underline" href="https://db-ip.com">
                  IP Geolocation by DB-IP
                </a>
                . Location is approximate.
              </p>
            )}
            <details className="rounded-lg border p-4 text-sm">
              <summary className="cursor-pointer font-medium">
                How these metrics work
              </summary>
              <p className="mt-3 text-muted-foreground">
                Unique users count resolved user or visitor identities;
                anonymous events without a person ID are excluded. The DAU chart counts these identities separately each day with recorded activity; this is an event-based definition, not GA4 engagement eligibility. Engagement
                sums recorded engagement time within this period. A bounced
                session has at most one pageview and less than ten seconds of
                engagement in this period. Sessions in the session table start
                within the selected period and show their full retained
                activity. Chart buckets use {timezone}; the date range uses UTC.
              </p>
            </details>
          </>
        )
      )}
    </div>
  );
}

type RealtimeData = {
  start: string;
  end: string;
  totals: AnalyticsRow;
  minutes: AnalyticsRow[];
  geography: AnalyticsRow[];
  campaigns: AnalyticsRow[];
};

function RealtimeReport({ path, query, revision }: { path: string; query: string; revision: number }) {
  const [result, setResult] = useState<RealtimeData | null>(null);
  const [error, setError] = useState("");
  const [dimension, setDimension] = useState<"geography" | "campaigns">("geography");
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setResult(null);
    setError("");
    async function refresh() {
      try {
        const data = await api<RealtimeData>(`${path}/analytics/realtime?${query}`, "GET", undefined, controller.signal);
        if (!controller.signal.aborted) { setResult(data); setError(""); }
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Realtime analytics unavailable");
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 15000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, query, revision]);
  const peak = Math.max(1, ...(result?.minutes ?? []).map(row => Number(row.unique_users)));
  return <Card className="h-full min-w-0 gap-0 py-3 shadow-xs">
    <CardContent className="space-y-2 px-4">
      <h3 className="text-sm font-medium">Active users in last 30 minutes</h3>
      <MutationError error={error} />
      {!result && !error && <p role="status">Loading realtime activity…</p>}
      {result && <>
        {error && <p className="text-sm text-muted-foreground">Refresh failed. Showing the last successful snapshot.</p>}
        <p className="text-2xl font-semibold tabular-nums">{number(result.totals.unique_users)}</p>
        <p className="text-xs text-muted-foreground">{number(result.totals.events)} events · {number(result.totals.sessions)} sessions</p>
        <div>
          <p className="mb-2 text-xs text-muted-foreground">Active users per minute</p>
          <div className="flex h-10 items-end gap-1" role="img" aria-label="Active users per minute for the last 30 minutes">
            {result.minutes.map(row => <div key={String(row.minute)} className="min-w-0 flex-1 bg-primary" style={{ height: `${Math.max(2, Number(row.unique_users) / peak * 100)}%` }} title={`${new Date(Number(row.minute) * 1000).toLocaleTimeString()}: ${number(row.unique_users)} active users`} />)}
          </div>
        </div>
        <div className="field">
          <Label htmlFor="realtime-breakdown">Realtime breakdown</Label>
          <select id="realtime-breakdown" className="h-8 w-full min-w-0 rounded-md border bg-card px-2 text-xs" value={dimension} onChange={e => setDimension(e.target.value as typeof dimension)}>
            <option value="geography">Country / region / city</option>
            <option value="campaigns">UTM parameters</option>
          </select>
        </div>
        <div className="max-h-24 overflow-auto">
          <DataTable rows={result[dimension]} emptyMessage="No activity in the last 30 minutes." />
        </div>
        <p className="text-[11px] text-muted-foreground">Updated {new Date(result.end).toLocaleTimeString()} · Refreshes every 15s</p>
        <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">How realtime counts work</summary>
        <details className="mt-2"><summary className="cursor-pointer">View minute data</summary><DataTable rows={result.minutes.map(row => ({ time: new Date(Number(row.minute) * 1000).toISOString(), unique_users: row.unique_users, events: row.events }))} /></details>
        <p className="mt-3 text-muted-foreground">Last 30 minutes, independent of report dates; other report filters apply. Users have at least one recorded event and a resolved identity. Per-minute and breakdown user counts overlap; they must not be added together. Empty UTM values mean no captured value. Breakdowns show up to 100 combinations.</p>
        <p className="text-xs text-muted-foreground">{number(result.totals.events_without_identity)} events without identity; {number(result.totals.events_without_location)} events without resolved location. <a href="https://db-ip.com" className="underline">IP Geolocation by DB-IP</a>. Location is approximate. Missing locations require a configured City GeoIP database and trusted proxy settings on the collector; localhost traffic has no public location.</p>
        </details>
      </>}
    </CardContent>
  </Card>;
}

function DataTable({ rows, emptyMessage = "No matching activity. Try a wider date range or clear your filters." }: { rows: AnalyticsRow[]; emptyMessage?: string }) {
  if (!rows.length)
    return (
      <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
        {emptyMessage}
      </div>
    );
  const columns = Object.keys(rows[0]);
  return (
    <div className="max-w-full overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((key) => (
              <TableHead key={key}>
                {labels[key] ?? key.replaceAll("_", " ")}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={index}>
              {columns.map((key) => (
                <TableCell
                  className="max-w-80 whitespace-normal break-words text-xs"
                  key={key}
                >
                  {row[key] === null || row[key] === ""
                    ? "Unknown"
                    : String(row[key])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
function Pager({
  offset,
  count,
  onChange,
}: {
  offset: number;
  count: number;
  onChange: (offset: number) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <Button
        size="sm"
        variant="outline"
        disabled={offset === 0}
        onClick={() => onChange(Math.max(0, offset - 25))}
      >
        Previous
      </Button>
      <span className="text-xs">Page {offset / 25 + 1}</span>
      <Button
        size="sm"
        variant="outline"
        disabled={count < 25 || offset >= 100000}
        onClick={() => onChange(offset + 25)}
      >
        Next
      </Button>
    </div>
  );
}

function Privacy({
  path,
  project,
  isOwner,
}: {
  path: string;
  project: Project;
  isOwner: boolean;
}) {
  const [jobs, setJobs] = useState<PrivacyJob[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [kind, setKind] = useState<"export" | "delete">("export");
  const [subject, setSubject] = useState<"project" | "user" | "visitor">(
    "user",
  );
  const [value, setValue] = useState("");
  const [confirm, setConfirm] = useState("");
  useEffect(() => {
    let active = true;
    api<PrivacyJob[]>(`${path}/jobs`)
      .then((items) => {
        if (active) setJobs(items);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [path, revision]);
  async function submit() {
    setBusy(true);
    setError("");
    try {
      await api(`${path}/jobs`, "POST", {
        kind,
        subject_kind: subject,
        subject_value: value,
        ...(kind === "delete" && subject === "project"
          ? { confirm_project_id: confirm }
          : {}),
      });
      setRevision((v) => v + 1);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to request job");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5">
      <h3 className="font-medium">Exports & deletion</h3>
      <p className="text-sm text-muted-foreground">
        Jobs run asynchronously in the worker. Deletion creates permanent
        suppression markers and cannot be undone. Exports expire after seven
        days. The backend and worker need the same private export storage.
      </p>
      <div className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-2">
        <div className="field">
          <Label htmlFor="privacy-kind">Operation</Label>
          <select
            id="privacy-kind"
            className={selectClass}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as typeof kind);
              if (e.target.value === "delete" && !isOwner) setSubject("user");
            }}
          >
            <option value="export">Export</option>
            <option value="delete">Delete permanently</option>
          </select>
        </div>
        <div className="field">
          <Label htmlFor="privacy-subject">Subject</Label>
          <select
            id="privacy-subject"
            className={selectClass}
            value={subject}
            onChange={(e) => setSubject(e.target.value as typeof subject)}
          >
            <option value="user">Application user ID</option>
            <option value="visitor">Visitor UUID</option>
            {(kind === "export" || isOwner) && (
              <option value="project">Entire project</option>
            )}
          </select>
        </div>
        {subject !== "project" && (
          <div className="field sm:col-span-2">
            <Label htmlFor="privacy-value">Subject ID</Label>
            <Input
              id="privacy-value"
              value={value}
              maxLength={256}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
        )}
        {subject === "project" && kind === "delete" && (
          <div className="field sm:col-span-2">
            <Label htmlFor="privacy-confirm">
              Type project ID to confirm: {project.id}
            </Label>
            <Input
              id="privacy-confirm"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
        )}
        <div className="sm:col-span-2">
          {kind === "delete" ? (
            <Confirm
              title="Permanently delete data?"
              description="This suppresses matching future events and schedules deletion of retained data. This action cannot be undone."
              busy={busy}
              action={submit}
            >
              <Button
                variant="destructive"
                disabled={
                  busy ||
                  (!value && subject !== "project") ||
                  (subject === "project" && confirm !== project.id)
                }
              >
                Request deletion
              </Button>
            </Confirm>
          ) : (
            <Button
              disabled={busy || (!value && subject !== "project")}
              onClick={() => void submit()}
            >
              Request export
            </Button>
          )}
        </div>
      </div>
      <MutationError error={error} />
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setRevision((v) => v + 1)}
        >
          Refresh jobs
        </Button>
      </div>
      {!jobs.length ? (
        <p className="text-sm text-muted-foreground">No privacy jobs yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Operation</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Requested</TableHead>
                <TableHead>Export</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((job) => (
                <TableRow key={job.id}>
                  <TableCell>{job.kind}</TableCell>
                  <TableCell>{job.subject_kind}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{job.state}</Badge>
                    {job.attempts > 0 && job.state === "pending" && (
                      <span className="ms-2 text-xs">Retrying</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {new Date(job.created_at).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    {job.kind === "export" &&
                      job.state === "complete" &&
                      job.expires_at &&
                      new Date(job.expires_at) > new Date() && (
                        <a
                          className="inline-flex items-center gap-1 text-primary underline"
                          href={`/api/backend/${path}/jobs/${job.id}/download`}
                        >
                          <ArrowDownToLine className="size-3" />
                          Download
                        </a>
                      )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
