"use client";
import { useState, type ReactNode } from "react";
import { Activity, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";

export type Run = (action: () => Promise<void>) => Promise<boolean>;

export function Stat({
  icon: Icon,
  label,
  value,
  detail,
}: {
  icon: typeof Activity;
  label: string;
  value: number;
  detail: string;
}) {
  return (
    <Card className="gap-0 rounded-xl py-5 shadow-xs">
      <CardContent className="px-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
        </div>
        <p className="mb-1 mt-3 text-3xl font-semibold tracking-tight tabular-nums">
          {value}
        </p>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </CardContent>
    </Card>
  );
}
export function Empty({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: typeof Activity;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-72 flex-col items-center justify-center rounded-xl border border-dashed bg-card px-5 py-12 text-center">
      <div className="mb-5 rounded-2xl border bg-background p-4">
        <Icon className="size-7 text-primary" aria-hidden="true" />
      </div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mb-6 mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>
      {children}
    </div>
  );
}
export function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Loading workspace">
      <span className="sr-only">Loading workspace…</span>
      <Skeleton className="mb-6 h-6 w-64 max-w-full" />
      <Skeleton className="mb-5 h-10 w-48" />
      {[1, 2].map((n) => (
        <Skeleton key={n} className="mb-4 h-36 rounded-xl" />
      ))}
    </div>
  );
}
export function MutationError({ error }: { error: string }) {
  return error ? (
    <p
      role="alert"
      className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
    >
      {error} Check the values and try again.
    </p>
  ) : null;
}

export function Confirm({
  children,
  title,
  description,
  action,
  busy,
  destructive = true,
}: {
  children: ReactNode;
  title: string;
  description: string;
  action: () => Promise<boolean>;
  busy: boolean;
  destructive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) {
          setOpen(v);
          setFailed(false);
        }
      }}
    >
      <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            Unable to complete this action. Check your connection and
            permissions, then try again.
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={async () => {
              if (await action()) setOpen(false);
              else setFailed(true);
            }}
          >
            {busy && <Loader2 className="animate-spin" />}
            {title.replace(/\?$/, "")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
