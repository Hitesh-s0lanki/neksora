"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown, RefreshCw, Sparkles } from "lucide-react";
import { api, type MarketingReport, type MarketingSettings } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const kinds = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" } as const;

function periodLabel(report: MarketingReport) {
  const formatter = new Intl.DateTimeFormat("en", {
    weekday: report.kind === "daily" ? "long" : undefined,
    month: "short", day: "numeric", year: "numeric", timeZone: report.timezone,
  });
  const start = formatter.format(new Date(report.period_start));
  // period_end is exclusive; show the final included calendar date.
  const end = formatter.format(new Date(new Date(report.period_end).getTime() - 1));
  return `${kinds[report.kind]} · ${start}${report.kind === "daily" ? "" : ` – ${end}`}`;
}

export function MarketingRecommendations({ path, canWrite }: { path: string; canWrite: boolean }) {
  const [reports, setReports] = useState<MarketingReport[]>([]);
  const [selected, setSelected] = useState("");
  const [kind, setKind] = useState("all");
  const [settings, setSettings] = useState<MarketingSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const reportId = useId();
  const current = reports.find(report => report.id === selected) ?? reports[0];

  useEffect(() => {
    const controller = new AbortController();
    setReports([]);
    setLoading(true);
    async function load() {
      try {
        const [result, config] = await Promise.all([
          api<{ reports: MarketingReport[] }>(`${path}/recommendations${kind === "all" ? "" : `?kind=${kind}`}`, "GET", undefined, controller.signal),
          api<MarketingSettings>(`${path}/recommendations/settings`, "GET", undefined, controller.signal),
        ]);
        if (!controller.signal.aborted) {
          setReports(result.reports);
          setSelected(old => result.reports.some(report => report.id === old) ? old : (result.reports[0]?.id ?? ""));
          setSettings(config);
          setError("");
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setReports([]);
          setError(err instanceof Error ? err.message : "Recommendations are unavailable");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    const timer = setInterval(() => { void load(); }, 60_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [path, kind, revision]);

  return (
    <details className="group rounded-xl border bg-card shadow-xs" data-marketing-recommendations>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Sparkles className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <h2 className="min-w-0 flex-1 truncate whitespace-nowrap text-sm font-medium" title="AI Marketing Recommendations">AI Marketing Recommendations</h2>
        <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-5 border-t px-4 py-5 sm:px-5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-2">
            <Label htmlFor={`${reportId}-kind`}>Report type</Label>
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger id={`${reportId}-kind`} className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Latest reports</SelectItem>
                <SelectItem value="daily">Daily</SelectItem>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {reports.length > 0 && (
            <div className="grid w-full min-w-0 gap-2 sm:w-auto sm:max-w-lg sm:flex-1">
              <Label htmlFor={`${reportId}-period`}>Reporting period</Label>
              <Select value={current?.id} onValueChange={setSelected}>
                <SelectTrigger id={`${reportId}-period`} className="w-full min-w-0"><SelectValue /></SelectTrigger>
                <SelectContent>{reports.map(report => <SelectItem key={report.id} value={report.id}>{periodLabel(report)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <Button variant="outline" size="sm" disabled={loading} onClick={() => setRevision(value => value + 1)}>
            <RefreshCw className={loading ? "animate-spin" : ""} aria-hidden="true" /> Refresh reports
          </Button>
        </div>
        <details className="text-sm text-muted-foreground">
          <summary className="min-h-9 cursor-pointer py-2">Schedule · 6:00 AM ({settings?.timezone ?? "project timezone"})</summary>
          <ul className="mt-2 list-disc space-y-2 ps-5">
            <li>Monday–Saturday: previous day.</li>
            <li>Sunday: previous Sunday–Saturday.</li>
            <li>On the 1st: full previous month.</li>
            <li>Saved reports use their own periods and do not follow the traffic filters below.</li>
          </ul>
        </details>
        {settings && !settings.enabled && <p className="text-sm text-muted-foreground">Scheduled recommendations are paused.</p>}
        {loading && <p role="status" className="text-sm text-muted-foreground">Loading recommendations…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!loading && !error && !current && <p className="text-sm text-muted-foreground">No saved report for this selection yet. Reports appear after the next scheduled analysis.</p>}
        {!loading && !error && current && (
          <article className="space-y-4" aria-label="Marketing analysis">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <h3 className="font-medium">{periodLabel(current)}</h3>
              <Badge variant="outline">{current.status.replaceAll("_", " ")}</Badge>
              <span className="text-muted-foreground">{current.timezone}</span>
            </div>
            {current.status === "running" && <p role="status" className="text-sm">Analysis is in progress. This panel refreshes automatically.</p>}
            {current.status === "failed" && <p role="alert" className="text-sm text-destructive">Analysis could not finish. The scheduler retries up to three times. An admin can check the analytics and model configuration if it remains unavailable.</p>}
            {current.payload?.reason && <p className="text-sm text-muted-foreground">{current.payload.reason}</p>}
            {current.payload && <>
              <p className="text-sm text-muted-foreground">
                Based on {current.payload.evidence.current.sessions.toLocaleString()} sessions and {current.payload.evidence.current.events.toLocaleString()} events.
                {current.payload.evidence.conversion_event_names.length ? ` Conversion events: ${current.payload.evidence.conversion_event_names.join(", ")}.` : " Conversion events have not been configured."}
                {" "}Data read {new Date(current.payload.evidence.collected_at).toLocaleString()}.
              </p>
              <ol className="space-y-4">
                {current.payload.suggestions.map(suggestion => (
                  <li key={suggestion.finding_id} className="rounded-lg border p-4">
                    <h4 className="font-medium">{suggestion.title}</h4>
                    {segmentLabel(suggestion.evidence) && <p className="mt-1 break-words text-sm text-muted-foreground">{segmentLabel(suggestion.evidence)}</p>}
                    <p className="mt-2 text-sm leading-relaxed">{suggestion.observation}</p>
                    <ul className="mt-3 list-disc space-y-2 ps-5 text-sm leading-relaxed">
                      {suggestion.steps.map(step => <li key={step}>{step}</li>)}
                    </ul>
                    <details className="mt-3 text-sm">
                      <summary className="min-h-9 cursor-pointer py-2 text-muted-foreground">Supporting data</summary>
                      <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                        {Object.entries(suggestion.evidence).map(([key, value]) => (
                          <div key={key} className="min-w-0 rounded-md bg-muted/50 p-2">
                            <dt className="text-muted-foreground">{key.replaceAll("_", " ")}</dt>
                            <dd className="mt-1 break-words">{evidenceValue(value)}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  </li>
                ))}
              </ol>
              <details className="text-sm text-muted-foreground">
                <summary className="min-h-9 cursor-pointer py-2">How to read this analysis</summary>
                <ul className="list-disc space-y-2 ps-5 leading-relaxed">
                  {Object.entries(current.payload.evidence.definitions).map(([key, definition]) => <li key={key}>{key.replaceAll("_", " ")}: {definition}</li>)}
                  {current.payload.evidence.limitations.map(item => <li key={item}>{item}</li>)}
                  {current.payload.evidence.truncated && <li>Only the largest campaign, landing-page and event groups are included.</li>}
                  <li>Suggestions are experiments to evaluate, without a guarantee of improvement.</li>
                </ul>
              </details>
            </>}
          </article>
        )}
        {canWrite && settings && <RecommendationSettings key={`${path}:${settings.timezone}:${settings.conversion_events.join(",")}:${settings.enabled}`} path={path} settings={settings} onSaved={() => setRevision(value => value + 1)} />}
      </div>
    </details>
  );
}

function evidenceValue(value: unknown): string {
  if (value === null || value === "") return "Not recorded";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "None configured";
  if (typeof value === "object") return Object.entries(value as Record<string, unknown>).map(([key, item]) => `${key.replaceAll("_", " ")}: ${evidenceValue(item)}`).join(" · ");
  return String(value);
}

function segmentLabel(evidence: Record<string, unknown>): string {
  if (typeof evidence.source === "string") return [
    `Source: ${evidence.source || "not recorded"}`,
    `Medium: ${evidence.medium || "not recorded"}`,
    `Campaign: ${evidence.campaign || "not recorded"}`,
    evidence.term ? `Term: ${evidence.term}` : "",
    evidence.content ? `Content: ${evidence.content}` : "",
  ].filter(Boolean).join(" · ");
  if (typeof evidence.landing_page === "string") return `Landing page: ${evidence.landing_page}`;
  if (typeof evidence.name === "string") return `Tracked event: ${evidence.name}`;
  return "";
}

function RecommendationSettings({ path, settings, onSaved }: { path: string; settings: MarketingSettings; onSaved: () => void }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  return <details className="border-t pt-4">
    <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium">Recommendation settings</summary>
    <form className="mt-4 grid max-w-xl gap-4" onSubmit={async event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      setBusy(true); setError(""); setSaved(false);
      try {
        await api(`${path}/recommendations/settings`, "PUT", {
          enabled: values.get("enabled") === "on",
          timezone: String(values.get("timezone")),
          conversion_events: String(values.get("events")).split(",").map(value => value.trim()).filter(Boolean),
        });
        setSaved(true); onSaved();
      } catch (err) { setError(err instanceof Error ? err.message : "Unable to save settings"); }
      finally { setBusy(false); }
    }}>
      <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} disabled={busy} /> Enable scheduled recommendations</label>
      <div className="grid gap-2"><Label htmlFor={`${id}-timezone`}>6 AM timezone</Label><Input id={`${id}-timezone`} name="timezone" defaultValue={settings.timezone} required maxLength={100} disabled={busy} /><p className="text-sm text-muted-foreground">Use an IANA timezone such as Asia/Kolkata or America/New_York.</p></div>
      <div className="grid gap-2"><Label htmlFor={`${id}-events`}>Conversion event names</Label><Input id={`${id}-events`} name="events" defaultValue={settings.conversion_events.join(", ")} placeholder="signup_completed, purchase_completed" maxLength={5139} disabled={busy} /><p className="text-sm text-muted-foreground">Exact tracked event names, separated by commas. Leave empty for traffic and tracking recommendations only. Changes apply to future reports.</p></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {saved && <p role="status" className="text-sm">Settings saved. They apply to the next scheduled analysis.</p>}
      <Button type="submit" className="w-fit" disabled={busy}>{busy ? "Saving…" : "Save recommendation settings"}</Button>
    </form>
  </details>;
}
