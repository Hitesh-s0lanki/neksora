"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { MutationError } from "./shared";
import { EventParameters } from "./event-parameters";

type Inspection = {
  event: { customer_id?: string | null; name: string };
  system_properties: Record<string, string | number | boolean>;
  properties: Record<string, unknown>;
};
const technicalKeys = new Set([
  "$event_id", "$session_id", "$device_id", "$user_id", "$customer_id", "$window_id",
  "distinct_id", "$session_number", "$session_started_at", "$is_identified",
]);

export function EventInspector({ path, eventId, canWrite, onCustomer, active = true }: {
  path: string; eventId: string; canWrite: boolean; onCustomer: (id: string) => void; active?: boolean;
}) {
  const [detail, setDetail] = useState<Inspection | null>(null);
  const [profile, setProfile] = useState<{ email: string | null } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const technicalRef = useRef<HTMLDetailsElement>(null);
  const profileRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!active) {
      profileRequest.current?.abort(); setBusy(false); setProfile(null);
      if (technicalRef.current) technicalRef.current.open = false;
    }
  }, [active]);
  useEffect(() => () => profileRequest.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null); setProfile(null); setError("");
    api<Inspection>(`${path}/analytics/events/${encodeURIComponent(eventId)}`, "GET", undefined, controller.signal)
      .then(value => { if (!controller.signal.aborted) setDetail(value); })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to load parameters"); });
    return () => controller.abort();
  }, [path, eventId, revision]);
  const context = Object.fromEntries(Object.entries(detail?.system_properties ?? {}).filter(([key]) => !technicalKeys.has(key)));
  const identifiers = Object.fromEntries(Object.entries(detail?.system_properties ?? {}).filter(([key]) => technicalKeys.has(key)));
  return <div className="min-w-0 space-y-6 rounded-xl bg-background/80 p-4 ring-1 ring-inset ring-border/60 sm:p-5">
    <MutationError error={error} />
    {!detail && !error && <p className="text-sm text-muted-foreground" role="status">Loading event parameters…</p>}
    {error && !detail && <Button type="button" variant="outline" size="sm" onClick={() => setRevision(v => v + 1)}>Retry</Button>}
    {detail && <>
      <section aria-label="Event parameters" className="space-y-3">
        <h4 className="text-sm font-medium">Event parameters</h4>
        <EventParameters properties={detail.properties} />
      </section>
      {Object.keys(context).length > 0 && <section aria-label="Event context" className="space-y-3">
        <h4 className="text-sm font-medium">Context</h4>
        <EventParameters properties={context} />
      </section>}
      <details ref={technicalRef} className="group min-w-0 border-t pt-3">
        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Technical details</summary>
        <div className="mt-4 min-w-0 space-y-4">
          <EventParameters properties={identifiers} />
          <div className="flex flex-wrap gap-2">
            {detail.event.customer_id && <Button type="button" variant="outline" size="sm" onClick={() => onCustomer(detail.event.customer_id!)}>View customer events</Button>}
            {canWrite && detail.event.customer_id && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={async () => {
              profileRequest.current?.abort();
              const controller = new AbortController(); profileRequest.current = controller;
              setBusy(true); setError("");
              try {
                const value = await api<{ email: string | null }>(`${path}/analytics/people/${encodeURIComponent(detail.event.customer_id!)}`, "GET", undefined, controller.signal);
                if (!controller.signal.aborted) setProfile(value);
              }
              catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to load profile"); }
              finally { if (!controller.signal.aborted) setBusy(false); }
            }}>Load current profile email</Button>}
          </div>
          {profile && <p className="break-all text-xs">Current profile email: {profile.email ?? "Not collected"}. This is the current value, not a historical event parameter.</p>}
        </div>
      </details>
    </>}
  </div>;
}
