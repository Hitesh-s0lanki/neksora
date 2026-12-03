"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Activity, Check, Copy, KeyRound, Loader2 } from "lucide-react";
import {
  api,
  type CollectionKey,
  type CollectionStatus,
  type Project,
} from "@/lib/api";
import { installationSnippet, installationUrl } from "@/lib/installation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MutationError } from "./shared";

export function Installation({
  project,
  path,
  canWrite,
  initialKey = "",
  onKeyCreated,
}: {
  project: Project;
  path: string;
  canWrite: boolean;
  initialKey?: string;
  onKeyCreated?: (key: string) => void;
}) {
  const id = useId();
  const [key, setKey] = useState(initialKey);
  const [collector, setCollector] = useState(
    process.env.NEXT_PUBLIC_COLLECTOR_URL || "http://localhost:8080/v1/batch",
  );
  const tracker =
    process.env.NEXT_PUBLIC_TRACKER_URL ||
    "https://neksora.hiteshsolanki4623.workers.dev/tracker.js";
  const [mode, setMode] = useState<"anonymous" | "identified">("anonymous");
  const [consent, setConsent] = useState<"pending" | "granted">("pending");
  const [collectCampaigns, setCollectCampaigns] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState<CollectionStatus | null>(null);
  let snippet = "";
  let validation = "";
  let localCollector = false;
  try {
    const url = installationUrl(collector.trim());
    localCollector = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    snippet = installationSnippet({
      key: key.trim(),
      collector: collector.trim(),
      tracker,
      mode: project.allow_identified ? mode : "anonymous",
      consent,
      collectCampaigns,
    });
  } catch (err) {
    validation =
      err instanceof Error ? err.message : "Check your installation settings.";
  }
  const agentPrompt = snippet
    ? `Set up Neksora analytics for this website.

Project: ${project.name}
Environment: ${project.environment}
Allowed origins: ${project.allowed_origins.join(", ")}

Inspect the framework and install the following tracking snippet once in the shared HTML head or root layout. Preserve the exact public collection key, collector URL, and configuration. Avoid duplicate installations. The tracker handles single-page navigation automatically.

${snippet}

${consent === "pending" ? "Connect the existing consent manager to window.neksora('setConsent', true) when analytics consent is granted, and window.neksora('setConsent', false) when denied or withdrawn. Restore the saved preference on each page load. Keep collection pending until consent is granted." : "Collection is configured to start immediately. Preserve the site's existing consent handling."}
${project.allow_identified && mode === "identified" ? "Connect identify and reset to the existing sign-in and sign-out flows using the Neksora SDK documentation." : "Keep collection anonymous; do not add visitor identity fields."}

Follow the SDK documentation at ${typeof window !== "undefined" ? window.location.origin : ""}/docs. Run the project's relevant checks. Verify that the tracker loads on an allowed origin and that events reach the configured collector after consent permits collection. Report any verification you could not complete. Never include server secrets in browser code.`
    : "";
  const promptCopied = !!agentPrompt && copiedPrompt === agentPrompt;

  async function generate() {
    setGenerating(true);
    setError("");
    setCopied(false);
    try {
      const created = await api<CollectionKey>(`${path}/keys`, "POST", {
        name: "Website installation",
      });
      if (!created.key)
        throw new Error("No collection key returned. Try again.");
      setKey(created.key);
      onKeyCreated?.(created.key);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to generate a key");
    } finally {
      setGenerating(false);
    }
  }
  async function verify() {
    setChecking(true);
    setError("");
    setStatus(null);
    try {
      setStatus(await api<CollectionStatus>(`${path}/analytics/status`));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to verify collection",
      );
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 break-words font-semibold">Connect {project.name}</h3>
          <Badge variant="secondary">{project.environment}</Badge>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          Install once on each page, then check that events reach this project.
        </p>
        <Link href="/docs" className="mt-3 inline-block text-sm font-medium text-primary underline underline-offset-4">
          Installation guide & SDK documentation
        </Link>
      </div>
      <div className="space-y-3 rounded-lg border p-4">
        <h4 className="font-medium">Set up with your coding agent</h4>
        <p className="text-sm text-muted-foreground">
          Copy this prompt into your coding agent to install tracking with this project’s settings.
        </p>
        <Button
          disabled={!agentPrompt || generating}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(agentPrompt);
              setCopiedPrompt(agentPrompt);
              setError("");
            } catch {
              setError("Select and copy the setup prompt below.");
            }
          }}
        >
          {promptCopied ? <Check /> : <Copy />}
          {promptCopied ? "Agent prompt copied" : "Copy agent prompt"}
        </Button>
        <details>
          <summary className="cursor-pointer text-sm">View setup prompt</summary>
          <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs">{agentPrompt || validation}</pre>
        </details>
        <p role="status" className="sr-only">{promptCopied ? "Setup agent prompt copied." : ""}</p>
      </div>

      {!project.enabled && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive"
        >
          Collection is paused. Enable it in project settings before testing
          your installation.
        </p>
      )}

      <section className="space-y-4" aria-labelledby={`${id}-configure`}>
        <h4 id={`${id}-configure`} className="font-medium">
          1. Configure your installation
        </h4>
        <div className="rounded-lg border bg-muted/50 p-3 text-sm">
          <p className="font-medium">Allowed website origins</p>
          <ul className="mt-1 space-y-1 text-muted-foreground">
            {project.allowed_origins.map((origin) => (
              <li key={origin} className="break-all">
                {origin}
              </li>
            ))}
          </ul>
          <p className="mt-2 hint">
            Use your website’s exact origin, including https:// and any port.
            Add missing origins in project settings.
          </p>
        </div>
        <div className="field">
          <Label htmlFor={`${id}-key`}>Collection key</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={`${id}-key`}
              className="min-w-0 flex-1 basis-56"
              placeholder="pk_…"
              value={key}
              disabled={generating}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setKey(e.target.value);
                setCopied(false);
              }}
            />
            {canWrite && (
              <Button
                variant="outline"
                disabled={generating || !!key.trim()}
                onClick={() => void generate()}
              >
                {generating ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <KeyRound />
                )}
                {generating ? "Generating…" : "Generate installation key"}
              </Button>
            )}
          </div>
          <p className="hint">
            {canWrite
              ? "New projects include an installation key. You can also paste a saved key or generate a replacement here. Save the setup prompt before leaving; raw keys cannot be retrieved later."
              : "Ask an owner or admin for this project’s public collection key. Existing key values cannot be retrieved."}
          </p>
        </div>
        <div className="field">
          <Label htmlFor={`${id}-collector`}>Collector URL</Label>
          <Input
            id={`${id}-collector`}
            type="url"
            value={collector}
            spellCheck={false}
            onChange={(e) => {
              setCollector(e.target.value);
              setCopied(false);
            }}
          />
          <p className="hint">
            The ingestion service’s full /v1/batch URL, reachable from your
            visitors’ browsers. The tracking script host only serves JavaScript.
          </p>
          {localCollector && (
            <p className="text-sm text-destructive">
              This collector is local to each visitor’s device. Use it for local
              testing; set your public HTTPS collector URL before installing on
              a live website.
            </p>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="field">
            <Label htmlFor={`${id}-mode`}>Collection mode</Label>
            <Select
              value={project.allow_identified ? mode : "anonymous"}
              onValueChange={(value) => {
                setMode(value as typeof mode);
                setCopied(false);
              }}
            >
              <SelectTrigger id={`${id}-mode`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="anonymous">Anonymous</SelectItem>
                <SelectItem
                  value="identified"
                  disabled={!project.allow_identified}
                >
                  Identified
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="hint">
              {project.allow_identified
                ? "Identified mode stores a browser visitor ID. Call identify after your app authenticates the user and reset on logout."
                : "Anonymous mode avoids persistent visitor IDs. Enable client identity fields in settings to use identified mode."}
            </p>
          </div>
          <div className="field">
            <Label htmlFor={`${id}-consent`}>Start collection</Label>
            <Select
              value={consent}
              onValueChange={(value) => {
                setConsent(value as typeof consent);
                setCopied(false);
              }}
            >
              <SelectTrigger id={`${id}-consent`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">Wait for consent</SelectItem>
                <SelectItem value="granted">Immediately</SelectItem>
              </SelectContent>
            </Select>
            <p className="hint">
              {consent === "pending"
                ? "No events are collected until your consent manager enables analytics."
                : "Collection starts when the script loads. Use only when your site’s consent requirements permit it. DNT and GPC still block collection."}
            </p>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={collectCampaigns} onChange={(e) => { setCollectCampaigns(e.target.checked); setCopied(false); }} />
          Collect UTM campaign parameters
        </label>
        <p className="hint">Collects source, medium, campaign, term and content from landing URLs. Keep personal data out of campaign values. Use identified mode for daily and realtime unique-user counts.</p>
      </section>

      <section className="min-w-0 space-y-3" aria-labelledby={`${id}-snippet`}>
        <h4 id={`${id}-snippet`} className="font-medium">
          2. Add the tracking snippet
        </h4>
        <p className="text-sm text-muted-foreground">
          Paste into your website’s HTML &lt;head&gt;, once per page. For a
          single-page app, load it once in the root layout; page changes are
          tracked automatically.
        </p>
        {snippet ? (
          <pre className="max-w-full overflow-x-auto rounded-lg border bg-muted p-4 text-xs leading-relaxed">
            <code>{snippet}</code>
          </pre>
        ) : (
          <p
            role="status"
            className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground"
          >
            {validation}
          </p>
        )}
        <Button
          variant="outline"
          disabled={!snippet || generating}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(snippet);
              setCopied(true);
              setError("");
            } catch {
              setError("Select and copy the snippet above.");
            }
          }}
        >
          <span aria-hidden="true">
            {copied ? (
              <Check className="size-4" />
            ) : (
              <Copy className="size-4" />
            )}
          </span>
          {copied ? "Copied" : "Copy snippet"}
        </Button>
        <p role="status" className="sr-only">
          {copied ? "Installation snippet copied." : ""}
        </p>
        {consent === "pending" && (
          <div className="space-y-2 text-sm">
            <p>
              Connect these calls to your consent manager. Reapply the visitor’s
              saved preference on every page load.
            </p>
            <pre className="max-w-full overflow-x-auto rounded-lg border bg-muted p-3 text-xs">
              <code>
                {
                  "// When analytics consent is granted\nwindow.neksora('setConsent', true);\n\n// When consent is denied or withdrawn\nwindow.neksora('setConsent', false);"
                }
              </code>
            </pre>
          </div>
        )}
        <p className="hint">
          Keep this public browser key in the snippet. Server secrets and Clerk
          keys never belong in website tracking code.
        </p>
      </section>

      <section
        className="space-y-3 rounded-lg border p-4"
        aria-labelledby={`${id}-verify`}
      >
        <h4 id={`${id}-verify`} className="font-medium">
          3. Verify processed activity
        </h4>
        <p className="text-sm text-muted-foreground">
          Open an allowed website,{" "}
          {consent === "pending" ? "grant analytics consent, " : ""}and browse a
          page. Then check collection. This checks retained activity for the
          project and environment, including earlier installations.
        </p>
        <Button
          disabled={checking || !project.enabled}
          onClick={() => void verify()}
        >
          <Activity />
          {checking ? "Checking…" : "Check collection"}
        </Button>
        {status && (
          <p role="status" className="text-sm">
            {status.collection_verified
              ? `Collection verified. ${Number(status.processed_events).toLocaleString()} retained events; latest event ${status.last_event_at ? new Date(status.last_event_at).toLocaleString() : "unknown"}.`
              : status.collector?.last_accepted_at
                ? "Events accepted; none are queryable yet. Check that the worker is running, wait a moment, and check again."
                : "No processed events yet. Check the key, origin, consent, collector, and worker, then try again."}
          </p>
        )}
        {status?.collector?.last_error_code && (
          <p className="text-sm text-destructive">
            Latest collector rejection: {status.collector.last_error_code}.
            Check Live events for collection details.
          </p>
        )}
      </section>
      <MutationError error={error} />
    </div>
  );
}
