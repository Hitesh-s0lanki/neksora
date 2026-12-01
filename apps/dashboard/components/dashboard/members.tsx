"use client";

import { OrganizationProfile, useOrganization, useOrganizationList } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api, type Organization } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { MutationError } from "./shared";

export function Members({ org, onRefresh }: { org: Organization; onRefresh: () => void }) {
  const { isLoaded, setActive } = useOrganizationList();
  const { organization } = useOrganization();
  const [clerkId, setClerkId] = useState(org.clerk_organization_id ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!isLoaded || !setActive || !clerkId) return;
    let active = true;
    setError("");
    void setActive({ organization: clerkId }).catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : "Unable to load members");
    });
    return () => { active = false; };
  }, [isLoaded, setActive, clerkId, retry]);

  async function enable() {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ clerk_organization_id: string }>(`organizations/${org.id}/clerk`, "POST");
      setClerkId(result.clerk_organization_id);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to enable member management");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <MutationError error={error} />
      {!clerkId ? (
        <div className="rounded-xl border bg-card p-6">
          <h3 className="text-base font-semibold">Workspace members</h3>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            {org.role === "owner"
              ? "Enable team access to invite members, manage pending invitations, and assign admin or member roles. Your existing members will keep their access."
              : "A workspace owner needs to enable member management for this workspace."}
          </p>
          {org.role === "owner" && (
            <Button className="mt-4" disabled={busy || !isLoaded} onClick={() => void enable()}>
              {busy && <Loader2 className="animate-spin" />} Enable member management
            </Button>
          )}
        </div>
      ) : error ? (
        <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>Try again</Button>
      ) : !isLoaded || organization?.id !== clerkId ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading members…
        </p>
      ) : (
        <>
          <Button variant="outline" onClick={onRefresh}>Refresh workspace access</Button>
          <OrganizationProfile
            key={clerkId}
            routing="hash"
            __experimental_startPath="/organization-members"
            afterLeaveOrganizationUrl="/app"
            appearance={{ elements: { rootBox: "w-full", cardBox: "w-full max-w-none shadow-none" } }}
          />
        </>
      )}
    </div>
  );
}
