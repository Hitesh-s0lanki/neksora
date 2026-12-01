"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Search, Users } from "lucide-react";
import { api, type Project } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { MutationError } from "./shared";

type Person = {
  person_id: string;
  user_id: string;
  customer_id: string | null;
  first_seen_at: string;
  last_seen_at: string;
  events: number;
  pageviews: number;
  sessions: number;
  country_code: string;
  device_type: string;
  browser: string;
};
type Inspection = {
  event: { event_id: string; timestamp: string; type: string; name: string };
  system_properties: Record<string, unknown>;
  properties: Record<string, unknown>;
};
type Detail = {
  user: Person;
  profile: { email: string | null; last_seen_at: string } | null;
  latest_identify: Inspection | null;
  events: Inspection[];
};
const date = (value: string) => new Date(
  /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : value.replace(" ", "T") + "Z",
).toLocaleString();
const userLabel = (person: Person) => person.user_id || person.person_id.replace(/^visitor:/, "");

function Properties({ values }: { values: Record<string, unknown> }) {
  const entries = Object.entries(values);
  if (!entries.length) return <p className="text-sm text-muted-foreground">No parameters saved.</p>;
  return (
    <dl className="grid min-w-0 gap-x-6 gap-y-3 sm:grid-cols-2">
      {entries.map(([key, value]) => (
        <div key={key} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{key}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-all text-sm">
            {typeof value === "object" ? JSON.stringify(value, null, 2) : String(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function UsersDirectory({ project, path, canWrite }: { project: Project; path: string; canWrite: boolean }) {
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ data: Person[]; total: number } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailRevision, setDetailRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const now = new Date();
    const params = new URLSearchParams({
      environment: project.environment,
      start: new Date(now.getTime() - 90 * 86400000).toISOString(),
      end: now.toISOString(), search, offset: String(offset), limit: "25",
    });
    setLoading(true);
    setError("");
    api<{ data: Person[]; total: number }>(`${path}/analytics/users?${params}`, "GET", undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setResult(value);
          if (offset && !value.data.length) setOffset(0);
        }
      })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, project.environment, search, offset, revision]);
  useEffect(() => {
    setDetail(null);
    setDetailError("");
    if (!selected) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ person_id: selected });
    api<Detail>(`${path}/analytics/users/detail?${params}`, "GET", undefined, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setDetail(value); })
      .catch((err: Error) => { if (!controller.signal.aborted) setDetailError(err.message); });
    return () => controller.abort();
  }, [selected, path, detailRevision]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            {loading ? "Users" : `${(result?.total ?? 0).toLocaleString()} ${search ? "matching" : "unique"} ${(result?.total ?? 0) === 1 ? "user" : "users"}`}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">Identified users and distinct visitors · Last 90 days</p>
        </div>
        <Button variant="outline" size="sm" className="h-9 min-h-9!" disabled={loading} onClick={() => setRevision((value) => value + 1)}>
          <RefreshCw className={loading ? "animate-spin" : ""} /> Refresh
        </Button>
      </div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
        event.preventDefault();
        setSearch(String(new FormData(event.currentTarget).get("search") ?? "").trim());
        setOffset(0);
      }}>
        <div className="relative w-full sm:max-w-80">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-muted-foreground" aria-hidden="true" />
          <Input name="search" aria-label="Search users" placeholder="User ID or visitor ID" maxLength={256} className="h-9 min-h-9! ps-9" />
        </div>
        <Button variant="outline" size="sm" className="h-9 min-h-9!">Search</Button>
      </form>
      <MutationError error={error} />
      {loading ? <Skeleton className="h-64 rounded-xl" aria-label="Loading users" /> : !error && (
        result?.data.length ? <>
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader><TableRow>
                <TableHead>User</TableHead><TableHead>Identity</TableHead><TableHead>Events</TableHead>
                <TableHead>Sessions</TableHead><TableHead>Last seen</TableHead><TableHead><span className="sr-only">Details</span></TableHead>
              </TableRow></TableHeader>
              <TableBody>{result.data.map((person) => (
                <TableRow key={person.person_id}>
                  <TableCell><span className="block max-w-60 truncate font-medium" title={userLabel(person)}>{userLabel(person)}</span></TableCell>
                  <TableCell><Badge variant="secondary">{person.user_id ? "Identified" : "Visitor"}</Badge></TableCell>
                  <TableCell className="tabular-nums">{Number(person.events).toLocaleString()}</TableCell>
                  <TableCell className="tabular-nums">{Number(person.sessions).toLocaleString()}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{date(person.last_seen_at)}</TableCell>
                  <TableCell><Button variant="ghost" size="sm" aria-label={`View user ${userLabel(person)}`} onClick={() => setSelected(person.person_id)}>View user</Button></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 text-xs text-muted-foreground">
            <span>{offset + 1}–{offset + result.data.length} of {result.total}</span>
            <Button variant="outline" size="sm" disabled={!offset} onClick={() => setOffset((value) => Math.max(0, value - 25))}>Previous</Button>
            <Button variant="outline" size="sm" disabled={offset + result.data.length >= result.total || offset >= 100000} onClick={() => setOffset((value) => value + 25)}>Next</Button>
          </div>
        </> : <div className="rounded-xl border border-dashed p-8 text-center">
          <Users className="mx-auto mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <h3 className="text-sm font-medium">{search ? "No matching users" : "No users recorded yet"}</h3>
          <p className="mt-2 text-sm text-muted-foreground">{search ? "Try another user ID or clear the search." : "Events without a user or visitor ID cannot be grouped into unique users."}</p>
        </div>
      )}
      <Dialog open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent className="w-[calc(100vw_-_2rem)] max-w-[calc(100vw_-_2rem)] sm:max-w-3xl">
          <DialogHeader className="text-start">
            <DialogTitle className="pe-8">User details</DialogTitle>
            <DialogDescription className="break-all">{selected} · Retained activity from the last 90 days</DialogDescription>
          </DialogHeader>
          {detailError ? <><MutationError error={detailError} /><Button variant="outline" onClick={() => setDetailRevision((value) => value + 1)}>Retry</Button></> : !detail ? <Skeleton className="h-48" aria-label="Loading user details" /> : (
            <div className="space-y-6">
              <section className="space-y-3">
                <h3 className="text-sm font-semibold">Identity & activity</h3>
                <Properties values={{
                  ...(detail.user.user_id ? { "User ID": detail.user.user_id } : {}),
                  ...(detail.user.customer_id ? { "Customer UUID": detail.user.customer_id } : {}),
                  "First seen": date(detail.user.first_seen_at), "Last seen": date(detail.user.last_seen_at),
                  Events: detail.user.events, Pageviews: detail.user.pageviews, Sessions: detail.user.sessions,
                }} />
              </section>
              <section className="space-y-3 border-t pt-4">
                <h3 className="text-sm font-semibold">Saved profile parameters</h3>
                {detail.profile?.email && <Properties values={{ "Current profile email": detail.profile.email }} />}
                {detail.latest_identify ? <>
                  <p className="text-xs text-muted-foreground">Latest identify event · {date(detail.latest_identify.event.timestamp)}</p>
                  <Properties values={detail.latest_identify.properties} />
                </> : <p className="text-sm text-muted-foreground">No identify parameters saved for this user.</p>}
                {!detail.profile && <p className="text-xs text-muted-foreground">{canWrite ? "No saved profile record is available. Event history is shown below." : "Profile email is available to workspace owners and admins when collected."}</p>}
              </section>
              {detail.events[0] && <section className="space-y-3 border-t pt-4">
                <h3 className="text-sm font-semibold">Latest tracking parameters</h3>
                <Properties values={detail.events[0].system_properties} />
                <h4 className="text-xs font-medium text-muted-foreground">Custom event parameters</h4>
                <Properties values={detail.events[0].properties} />
              </section>}
              <section className="space-y-3 border-t pt-4">
                <h3 className="text-sm font-semibold">Recent events</h3>
                <p className="text-xs text-muted-foreground">Up to 25 events. Parameters belong to each event’s timestamp.</p>
                {detail.events.map((entry) => <details key={entry.event.event_id} className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm">{entry.event.name || entry.event.type} <span className="ms-2 text-xs text-muted-foreground">{date(entry.event.timestamp)}</span></summary>
                  <div className="mt-4 space-y-4"><Properties values={entry.system_properties} /><Properties values={entry.properties} /></div>
                </details>)}
              </section>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
