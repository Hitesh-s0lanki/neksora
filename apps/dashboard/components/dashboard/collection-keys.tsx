"use client";
import { useEffect, useId, useState } from "react";
import { Check, Copy, KeyRound, Plus, RefreshCw } from "lucide-react";
import { api, type CollectionKey } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { type Run, MutationError, Confirm } from "./shared";
export function CollectionKeys({
  path,
  busy,
  run,
  revealed,
  setRevealed,
}: {
  path: string;
  busy: boolean;
  run: Run;
  revealed: string | null;
  setRevealed: (key: string | null) => void;
}) {
  const [keys, setKeys] = useState<CollectionKey[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const id = useId();
  async function loadKeys() {
    setKeys(await api<CollectionKey[]>(`${path}/keys`));
  }
  const keyRun: Run = (action) => {
    setError("");
    return run(async () => {
      try {
        await action();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to update keys");
        throw err;
      }
    });
  };
  useEffect(() => {
    let active = true;
    setLoading(true);
    api<CollectionKey[]>(`${path}/keys`)
      .then((items) => {
        if (active) setKeys(items);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [path]);
  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          Public browser keys for your SDK. These keys cannot access the
          management API.
        </p>
        <Button
          variant="outline"
          size="icon"
          aria-label="Refresh collection keys"
          disabled={busy || loading}
          onClick={() => void keyRun(loadKeys)}
        >
          <RefreshCw />
        </Button>
      </div>
      {revealed && (
        <Alert className="border-primary/25 bg-accent">
          <KeyRound />
          <AlertTitle>Copy this key now</AlertTitle>
          <AlertDescription>
            <p>It is shown only once. Save it before closing this project.</p>
            <code className="my-3 block w-full select-all break-all rounded-md border bg-card p-3 text-xs text-foreground">
              {revealed}
            </code>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(revealed);
                    setCopied(true);
                    setCopyError("");
                  } catch {
                    setCopyError("Select the key above and copy it manually.");
                  }
                }}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? "Copied" : "Copy key"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setRevealed(null);
                  setCopied(false);
                  setCopyError("");
                }}
              >
                Dismiss key
              </Button>
            </div>
            <p role="status">{copyError}</p>
          </AlertDescription>
        </Alert>
      )}
      <MutationError error={error} />
      {loading ? (
        <Skeleton className="h-24" />
      ) : keys?.length === 0 ? (
        <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">
          No collection keys yet. Generate your first key below.
        </div>
      ) : (
        keys?.map((key) => (
          <div
            key={key.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
          >
            <div className="min-w-0">
              <p className="break-words text-sm font-medium">{key.name}</p>
              <p className="mt-1 break-all text-xs text-muted-foreground">
                {key.prefix || "Legacy key"}… ·{" "}
                {key.revoked_at ? "Revoked" : "Active"}
              </p>
            </div>
            {!key.revoked_at && (
              <div className="flex gap-2">
                <Confirm
                  title="Rotate key?"
                  description="The current key will stop working. Update your SDK with the new key after rotation."
                  busy={busy}
                  action={() =>
                    keyRun(async () => {
                      setRevealed(null);
                      const created = await api<CollectionKey>(
                        `${path}/keys/${key.id}/rotate`,
                        "POST",
                      );
                      setRevealed(created.key!);
                      setCopied(false);
                      setCopyError("");
                      await loadKeys();
                    })
                  }
                >
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !!revealed}
                  >
                    Rotate
                  </Button>
                </Confirm>
                <Confirm
                  title="Revoke key?"
                  description="This key will stop accepting events immediately. This action cannot be undone."
                  busy={busy}
                  action={() =>
                    keyRun(async () => {
                      await api(`${path}/keys/${key.id}`, "DELETE");
                      await loadKeys();
                    })
                  }
                >
                  <Button
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    size="sm"
                    disabled={busy}
                  >
                    Revoke
                  </Button>
                </Confirm>
              </div>
            )}
          </div>
        ))
      )}
      <form
        className="border-t pt-5"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const name = new FormData(form).get("name");
          void keyRun(async () => {
            const created = await api<CollectionKey>(`${path}/keys`, "POST", {
              name,
            });
            setRevealed(created.key!);
            setCopied(false);
            setCopyError("");
            form.reset();
            await loadKeys();
          });
        }}
      >
        <div className="field">
          <Label htmlFor={`${id}-key`}>Key name</Label>
          <div className="flex flex-wrap gap-3">
            <Input
              id={`${id}-key`}
              className="min-w-0 flex-1 basis-48"
              name="name"
              required
              maxLength={100}
              pattern=".*\S.*"
              placeholder="Website tracking"
              disabled={busy || !!revealed}
            />
            <Button disabled={busy || !!revealed}>
              <Plus />
              Generate key
            </Button>
          </div>
          {revealed && (
            <p className="hint">
              Save and dismiss the key above before generating another.
            </p>
          )}
        </div>
      </form>
    </div>
  );
}
