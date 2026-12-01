"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { Activity, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, FileText, MousePointer2, Pause, RefreshCw, SlidersHorizontal, UserRound, Users, X } from "lucide-react";
import { Popover } from "radix-ui";
import { api, type AnalyticsResult, type CollectionStatus, type Project } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { MutationError } from "./shared";
import { EventInspector } from "./event-inspector";
import { EventParameters } from "./event-parameters";

type EventRow = {
  event_id: string;
  name: string;
  type: string;
  timestamp: string;
  url?: string | null;
  properties?: Record<string, unknown>;
};
type EventPage = { rows: EventRow[]; page: number; size: number; hasNext: boolean };
const PAGE_SIZES = [10, 25, 50, 100];
const MAX_OFFSET = 100000;
const actionClass = "transition-[scale,color,background-color,border-color,box-shadow] duration-150 ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100";

type Filters = { event_name: string; customer_id: string; country: string; device: string };
const emptyFilters: Filters = { event_name: "", customer_id: "", country: "", device: "" };
const uuidPattern = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

function eventTime(value: string) {
  const normalized = value.replace(" ", "T");
  const date = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(normalized) ? normalized : normalized + "Z");
  return Number.isNaN(date.getTime()) ? null : date;
}
function pagePath(value?: string | null) {
  if (!value) return "No page";
  try { const url = new URL(value); return url.pathname + url.hash; }
  catch { return value; }
}

export function LiveEvents({ project, path, canWrite }: { project: Project; path: string; canWrite: boolean }) {
  const id = useId();
  const [result, setResult] = useState<EventPage | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [windowEnd, setWindowEnd] = useState(() => new Date().toISOString());
  const rows = result?.rows ?? [];
  const [error, setError] = useState("");
  const [status, setStatus] = useState<CollectionStatus | null>(null);
  const [revision, setRevision] = useState(0);
  const [poll, setPoll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [draft, setDraft] = useState<Filters>(emptyFilters);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [eventId, setEventId] = useState("");
  const [lookup, setLookup] = useState<CollectionStatus | null>(null);
  const [lookupId, setLookupId] = useState("");
  const [looking, setLooking] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const refresh = useCallback((clearSelection = false) => {
    setLoading(true); setPageIndex(0); setWindowEnd(new Date().toISOString());
    setRevision(value => value + 1);
    if (clearSelection) setSelected(null);
  }, []);
  const apply = (next: Filters) => {
    setFilters(next); setDraft(next); setFilterOpen(false); setSelected(null); setLookup(null);
    setPageIndex(0); setLoading(true); setWindowEnd(new Date().toISOString());
    setRevision(value => value + 1);
  };
  const goToPage = (next: number) => {
    setLoading(true); setSelected(null); setPageIndex(next); setRevision(value => value + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    const params = new URLSearchParams({
      environment: project.environment,
      start: new Date(new Date(windowEnd).getTime() - 86400000).toISOString(), end: windowEnd,
      limit: String(pageSize + 1), offset: String(pageIndex * pageSize),
    });
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    api<AnalyticsResult<EventRow>>(`${path}/analytics/events?${params}`, "GET", undefined, controller.signal)
      .then(events => {
        if (!controller.signal.aborted) {
          setResult({ rows: events.data.slice(0, pageSize), page: pageIndex, size: pageSize, hasNext: events.data.length > pageSize });
          setError("");
        }
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to load events");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, project.environment, filters, pageIndex, pageSize, windowEnd, revision]);
  // Diagnostic counters are independent of pagination and cannot block the list.
  useEffect(() => {
    const controller = new AbortController();
    api<CollectionStatus>(`${path}/analytics/status`, "GET", undefined, controller.signal)
      .then(value => { if (!controller.signal.aborted) setStatus(value); })
      .catch(() => { if (!controller.signal.aborted) setStatus(null); });
    return () => controller.abort();
  }, [path, windowEnd]);
  useEffect(() => {
    if (!poll || pageIndex > 0 || loading) return;
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 15000);
    return () => clearInterval(timer);
  }, [poll, pageIndex, loading, refresh]);
  const displayPage = result?.page ?? 0;
  const rangeStart = rows.length ? displayPage * (result?.size ?? pageSize) + 1 : 0;
  const rangeEnd = rows.length ? rangeStart + rows.length - 1 : 0;
  const filterEntries: [keyof Filters, string, string][] = [
    ["event_name", "Event", filters.event_name], ["customer_id", "Customer", filters.customer_id ? "Selected" : ""],
    ["country", "Country", filters.country], ["device", "Device", filters.device],
  ];

  return <div className="min-w-0 space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/8 text-primary"><Activity className="size-5" strokeWidth={1.5} aria-hidden="true" /></div>
        <div className="space-y-1">
          <h3 className="text-base font-semibold tracking-tight">Recent processed events</h3>
          <p className="text-xs text-muted-foreground">Last 24 hours{status ? ` · ${Number(status.active_sessions ?? 0).toLocaleString()} active sessions` : ""}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="me-1 flex min-h-9 items-center gap-2 rounded-lg bg-muted/40 px-2.5">
          <Switch id={`${id}-auto-refresh`} checked={poll} onCheckedChange={setPoll} aria-label="Auto-refresh events" />
          <Label htmlFor={`${id}-auto-refresh`} className="cursor-pointer text-xs font-normal text-muted-foreground">Auto-refresh</Label>
        </div>
        <Button type="button" variant="outline" size="sm" className={actionClass} disabled={loading} onClick={() => refresh(true)}>
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} strokeWidth={1.5} aria-hidden="true" /> Refresh
        </Button>
        <Popover.Root open={filterOpen} onOpenChange={open => { if (open) setDraft(filters); setFilterOpen(open); }}>
          <Popover.Trigger asChild>
            <Button type="button" variant="outline" size="sm" className={actionClass} aria-label={activeFilters ? `Filters, ${activeFilters} active` : "Filters"}>
              <SlidersHorizontal className="size-3.5" aria-hidden="true" /> Filters
              {activeFilters > 0 && <span className="rounded bg-primary/10 px-1.5 text-xs text-primary">{activeFilters}</span>}
            </Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="end" sideOffset={8} collisionPadding={16} aria-labelledby={`${id}-filters-title`}
              className="z-50 max-h-[min(36rem,85dvh)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg outline-none">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h4 id={`${id}-filters-title`} className="text-sm font-medium">Filter events</h4>
                <Popover.Close asChild><Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Close filters"><X className="size-4" /></Button></Popover.Close>
              </div>
              <form aria-label="Event filters" className="space-y-4" onSubmit={e => {
                e.preventDefault(); apply({ ...draft, event_name: draft.event_name.trim(), customer_id: draft.customer_id.trim(), country: draft.country.trim().toUpperCase() });
              }}>
                <div className="field">
                  <Label htmlFor={`${id}-event`}>Event name</Label>
                  <Input id={`${id}-event`} value={draft.event_name} onChange={e => setDraft({ ...draft, event_name: e.target.value })} placeholder="All events" maxLength={200} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="field"><Label htmlFor={`${id}-country`}>Country code</Label>
                    <Input id={`${id}-country`} value={draft.country} onChange={e => setDraft({ ...draft, country: e.target.value })} placeholder="All" maxLength={2} pattern="[A-Za-z]{2}" /></div>
                  <div className="field"><Label htmlFor={`${id}-device`}>Device</Label>
                    <select id={`${id}-device`} value={draft.device} onChange={e => setDraft({ ...draft, device: e.target.value })} className="h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm">
                      <option value="">All devices</option><option value="desktop">Desktop</option><option value="mobile">Mobile</option><option value="tablet">Tablet</option>
                    </select></div>
                </div>
                <div className="field"><Label htmlFor={`${id}-customer`}>Customer UUID</Label>
                  <Input id={`${id}-customer`} value={draft.customer_id} onChange={e => setDraft({ ...draft, customer_id: e.target.value })} placeholder="All customers" pattern={uuidPattern} /></div>
                <div className="flex flex-wrap justify-between gap-3 border-t pt-4">
                  <Button type="button" variant="ghost" size="sm" className={actionClass} onClick={() => apply(emptyFilters)}>Clear filters</Button>
                  <Button type="submit" size="sm" className={actionClass}>Apply filters</Button>
                </div>
              </form>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </div>
    {(activeFilters > 0 || (poll && pageIndex > 0)) && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {filterEntries.filter(([, , value]) => value).map(([key, label, value]) => <span key={key} className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/15 bg-primary/5 py-1 ps-2.5 pe-1 text-xs">
        <span className="truncate">{label}: <span className="font-medium text-foreground">{value}</span></span>
        <button type="button" aria-label={`Remove ${label.toLowerCase()} filter`} onClick={() => apply({ ...filters, [key]: "" })} className="flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring"><X className="size-3" aria-hidden="true" /></button>
      </span>)}
      {poll && pageIndex > 0 && <span className="inline-flex items-center gap-1.5"><Pause className="size-3" aria-hidden="true" /> Auto-refresh paused on older pages</span>}
    </div>}
    <MutationError error={error} />
    {error && result && <p className="text-xs text-muted-foreground">Showing the last successful results. Use Refresh or try the page again.</p>}
    <div className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-[0_2px_8px_-4px_rgb(0_0_0/0.12)]" aria-busy={loading}>
      <div className="flex min-h-10 items-center justify-between gap-3 border-b bg-muted/20 px-4 py-2.5">
        <span className="inline-flex items-center gap-2 text-xs font-medium"><span className={`size-1.5 rounded-full ${poll && !pageIndex ? "bg-primary" : "bg-muted-foreground/40"}`} aria-hidden="true" /> Event stream</span>
        <span role="status" aria-live="polite" className="text-xs text-muted-foreground">{loading && result ? "Updating events…" : rows.length ? `${rows.length} ${rows.length === 1 ? "event" : "events"} on this page` : loading ? "Loading events…" : "No events"}</span>
      </div>
      <div className="hidden grid-cols-[minmax(10rem,1.1fr)_minmax(0,2fr)_minmax(0,1fr)_5rem] gap-4 border-b bg-muted/10 px-4 py-2.5 text-[11px] font-medium tracking-wide text-muted-foreground md:grid" aria-hidden="true">
        <span>Event</span><span>Parameters</span><span>Page</span><span className="text-end">Time</span>
      </div>
      {loading && !result ? <div className="divide-y" aria-label="Loading events">
        {Array.from({ length: 5 }, (_, index) => <div key={index} className="grid grid-cols-[1fr_2fr] items-center gap-6 px-4 py-5">
          <div className="flex items-center gap-3"><Skeleton className="size-8 shrink-0 motion-reduce:animate-none" /><div className="w-full space-y-2"><Skeleton className="h-3 w-3/4 motion-reduce:animate-none" /><Skeleton className="h-2 w-1/3 motion-reduce:animate-none" /></div></div>
          <div className="flex gap-2"><Skeleton className="h-6 w-24 motion-reduce:animate-none" /><Skeleton className="h-6 w-16 motion-reduce:animate-none" /></div>
        </div>)}
      </div> : rows.length > 0 ? <div className={`divide-y transition-opacity duration-150 motion-reduce:transition-none ${loading ? "opacity-60" : "opacity-100"}`}>
        {rows.map(event => <EventListItem key={event.event_id} event={event} expanded={selected === event.event_id}
          onToggle={() => setSelected(selected === event.event_id ? null : event.event_id)} regionId={`${id}-event-${event.event_id}`}
          path={path} canWrite={canWrite} onCustomer={customer => apply({ ...filters, customer_id: customer })} />)}
      </div> : !error && <div className="flex flex-col items-center px-5 py-14 text-center">
        <div className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted/60"><Activity className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" /></div>
        <p className="text-sm font-medium">No events to show</p><p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">{activeFilters ? "Try removing a filter to see more events." : "Your events and their parameters will appear here after processing."}</p>
        {activeFilters > 0 && <Button type="button" variant="link" size="sm" className="mt-2" onClick={() => apply(emptyFilters)}>Clear all filters</Button>}
      </div>}
      <nav aria-label="Event pagination" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t bg-muted/20 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="tabular-nums" role="status" aria-live="polite">{rows.length ? `Showing ${rangeStart.toLocaleString()}–${rangeEnd.toLocaleString()}` : "0 events"}</span>
          <div className="flex items-center gap-2"><Label htmlFor={`${id}-page-size`} className="text-xs font-normal text-muted-foreground">Rows per page</Label>
            <select id={`${id}-page-size`} value={pageSize} disabled={loading} onChange={e => {
              const size = Number(e.target.value); if (!PAGE_SIZES.includes(size)) return;
              setLoading(true); setPageSize(size); setPageIndex(0); setSelected(null);
            }} className="h-8 min-w-16 rounded-md border bg-background px-2 text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              {PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
            </select></div>
        </div>
        <div className="ms-auto flex items-center gap-1.5">
          <span aria-current="page" className="me-1 rounded-md bg-background px-2.5 py-1.5 text-xs font-medium tabular-nums ring-1 ring-inset ring-border">Page {displayPage + 1}</span>
          <Button type="button" variant="ghost" size="icon-sm" className={actionClass} disabled={loading || displayPage === 0} aria-label="First page" title="First page" onClick={() => goToPage(0)}><ChevronsLeft className="size-4 rtl:rotate-180" strokeWidth={1.5} /></Button>
          <Button type="button" variant="outline" size="icon-sm" className={actionClass} disabled={loading || displayPage === 0} aria-label="Previous page" title="Previous page" onClick={() => goToPage(displayPage - 1)}><ChevronLeft className="size-4 rtl:rotate-180" strokeWidth={1.5} /></Button>
          <Button type="button" variant="outline" size="icon-sm" className={actionClass} disabled={loading || !result?.hasNext || (displayPage + 1) * pageSize > MAX_OFFSET} aria-label="Next page" title="Next page" onClick={() => goToPage(displayPage + 1)}><ChevronRight className="size-4 rtl:rotate-180" strokeWidth={1.5} /></Button>
        </div>
      </nav>
    </div>

    <details className="min-w-0 border-t pt-4">
      <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Collection diagnostics</summary>
      <div className="mt-4 space-y-4">
        <p className="text-xs text-muted-foreground">Check delivery and look up an event from a network request.</p>
        {status?.collector?.last_accepted_at && <p className="text-xs text-muted-foreground">{Number(status.collector.accepted_events).toLocaleString()} submissions accepted · latest {new Date(status.collector.last_accepted_at).toLocaleString()}. Submissions include retries.</p>}
        {status?.collector?.last_error_code && <p className="text-xs text-destructive">Latest collection error: {status.collector.last_error_code}</p>}
        <form className="flex flex-wrap items-end gap-3" onSubmit={async e => {
          e.preventDefault(); setLooking(true); setLookupError(""); setLookup(null);
          const requested = eventId.trim();
          try { const result = await api<CollectionStatus>(`${path}/analytics/status?event_id=${encodeURIComponent(requested)}`); setLookupId(requested); setLookup(result); }
          catch (err) { setLookupError(err instanceof Error ? err.message : "Unable to check event"); }
          finally { setLooking(false); }
        }}>
          <div className="field min-w-0 flex-1"><Label htmlFor={`${id}-debug-event`}>Check an event ID</Label>
            <Input id={`${id}-debug-event`} value={eventId} onChange={e => setEventId(e.target.value)} placeholder="Event UUID" required pattern={uuidPattern} /></div>
          <Button type="submit" variant="outline" size="sm" disabled={looking}>{looking ? "Checking…" : "Check event"}</Button>
        </form>
        <MutationError error={lookupError} />
        {lookup && <p role="status" className="text-xs">{lookup.event_state === "processed" ? "Processed: event details are available below." : lookup.event_state === "accepted" ? "Accepted: waiting for processing." : "Event not found in retained events or the latest delivery receipt."}</p>}
        {lookup?.event_state === "processed" && <EventInspector key={lookupId} path={path} eventId={lookupId} canWrite={canWrite} onCustomer={customer => apply({ ...filters, customer_id: customer })} />}
      </div>
    </details>
  </div>;
}


function EventListItem({ event, expanded, onToggle, regionId, path, canWrite, onCustomer }: {
  event: EventRow; expanded: boolean; onToggle: () => void; regionId: string;
  path: string; canWrite: boolean; onCustomer: (customer: string) => void;
}) {
  const [hasOpened, setHasOpened] = useState(expanded);
  useEffect(() => { if (expanded) setHasOpened(true); }, [expanded]);
  const Icon = event.type === "page" ? FileText : event.type === "identify" ? UserRound : event.type === "group" ? Users : MousePointer2;
  const typeLabel = event.type === "page" ? "Page view" : event.type === "identify" ? "Identify" : event.type === "group" ? "Group" : "Tracked event";
  const time = eventTime(event.timestamp);
  return <div className={`min-w-0 border-s-2 transition-[background-color,border-color] duration-150 motion-reduce:transition-none ${expanded ? "border-s-primary bg-primary/[0.025]" : "border-s-transparent hover:bg-muted/25"}`}>
    <article aria-label={`${event.name} event`} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-3.5 py-3.5 md:grid-cols-[minmax(10rem,1.1fr)_minmax(0,2fr)_minmax(0,1fr)_5rem]">
      <button type="button" aria-label={event.name} aria-expanded={expanded} aria-controls={regionId} onClick={onToggle}
        className="group flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
        <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 motion-reduce:transition-none ${expanded ? "bg-primary/10 text-primary" : "bg-muted/70 text-muted-foreground group-hover:bg-primary/8 group-hover:text-primary"}`} aria-hidden="true"><Icon className="size-4" strokeWidth={1.5} /></span>
        <span className="min-w-0 flex-1"><span className="block break-all text-[13px] font-medium leading-snug">{event.name}</span><span className="mt-0.5 block text-[11px] text-muted-foreground" aria-hidden="true">{typeLabel}</span></span>
        <ChevronDown className={`size-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none ${expanded ? "" : "-rotate-90 rtl:rotate-90"}`} strokeWidth={1.5} aria-hidden="true" />
      </button>
      <div className="col-span-2 min-w-0 md:col-span-1 md:col-start-2 md:row-start-1"><EventParameters properties={event.properties ?? {}} compact /></div>
      <p className="hidden min-w-0 truncate text-xs text-muted-foreground md:block" title={event.url ?? undefined}>{pagePath(event.url)}</p>
      <time dateTime={time?.toISOString()} title={time?.toLocaleString() ?? event.timestamp} className="col-start-2 row-start-1 text-end text-[11px] tabular-nums text-muted-foreground md:col-start-4">
        {time ? time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—"}
      </time>
    </article>
    <div id={regionId} role="region" aria-label={`${event.name} details`} aria-hidden={!expanded} inert={!expanded}
      className="grid transition-[grid-template-rows,opacity] duration-150 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none"
      style={{ gridTemplateRows: expanded ? "1fr" : "0fr", opacity: expanded ? 1 : 0 }}>
      <div className="min-h-0 overflow-hidden"><div className="px-3.5 pb-4 pt-1">
        {(expanded || hasOpened) && <EventInspector path={path} eventId={event.event_id} active={expanded} canWrite={canWrite} onCustomer={onCustomer} />}
      </div></div>
    </div>
  </div>;
}
