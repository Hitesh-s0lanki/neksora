"use client";
import { useEffect, useState } from "react";
import { useOrganizationList } from "@clerk/nextjs";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { MutationError } from "./shared";

type Invitation = {
  id: string;
  organization_name?: string;
  email?: string;
  role: string;
  expires_at: string;
};
export function IncomingInvitations({ onAccepted }: { onAccepted: () => void }) {
  const { isLoaded, userInvitations, setActive } = useOrganizationList({
    userInvitations: { infinite: true, pageSize: 100 },
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <MutationError error={error} />
      {isLoaded && userInvitations.data?.map((invitation) => (
        <div key={invitation.id} className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
          <p className="text-sm">You’re invited to <strong>{invitation.publicOrganizationData.name}</strong>.</p>
          <Button disabled={busy} onClick={async () => {
            setBusy(true);
            setError("");
            try {
              await invitation.accept();
              await userInvitations.revalidate();
              await setActive?.({ organization: invitation.publicOrganizationData.id });
              onAccepted();
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to accept invitation");
            } finally {
              setBusy(false);
            }
          }}>Accept invitation</Button>
        </div>
      ))}
      {userInvitations.hasNextPage && (
        <Button variant="outline" disabled={userInvitations.isFetching} onClick={() => void userInvitations.fetchNext()}>More invitations</Button>
      )}
      <LegacyIncomingInvitations onAccepted={onAccepted} />
    </>
  );
}

function LegacyIncomingInvitations({
  onAccepted,
}: {
  onAccepted: () => void;
}) {
  const [items, setItems] = useState<Invitation[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api<Invitation[]>("invitations")
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, []);
  if (!items.length && !error) return null;
  return (
    <div className="mb-6 space-y-3">
      <MutationError error={error} />
      {items.map((item) => (
        <div
          key={item.id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
        >
          <p className="text-sm">
            You’re invited to <strong>{item.organization_name}</strong> as{" "}
            {item.role}.
          </p>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await api(`invitations/${item.id}/accept`, "POST");
                setItems((old) => old.filter((i) => i.id !== item.id));
                onAccepted();
              } catch (err) {
                setError(
                  err instanceof Error
                    ? err.message
                    : "Unable to accept invitation",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            Accept invitation
          </Button>
        </div>
      ))}
    </div>
  );
}
