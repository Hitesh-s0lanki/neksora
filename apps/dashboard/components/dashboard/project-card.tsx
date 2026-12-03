"use client";
import { useId, useState } from "react";
import {
  ChevronRight,
  Globe2,
  KeyRound,
  Loader2,
  Settings2,
} from "lucide-react";
import { api, type Project } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { type Run, MutationError } from "./shared";
import { CollectionKeys } from "./collection-keys";
import { Installation } from "./installation";
export function ProjectCard({
  project,
  base,
  canWrite,
  busy,
  run,
  onUpdate,
}: {
  project: Project;
  base: string;
  canWrite: boolean;
  busy: boolean;
  run: Run;
  onUpdate: (p: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  const [localError, setLocalError] = useState("");
  const [revealed, setRevealed] = useState<string | null>(null);
  const path = `${base}/${project.id}`;
  return (
    <article
      aria-label={project.name}
      className="grid gap-4 p-5 xl:grid-cols-[minmax(0,1fr)_112px_160px_180px] xl:items-center xl:gap-5"
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-muted">
          <Globe2 className="size-5 text-muted-foreground" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold">
            {project.name}
          </h3>
          <p className="mt-1 break-all text-sm text-muted-foreground">
            {project.allowed_origins[0] || "No origins configured"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {project.events_per_minute.toLocaleString()} events/min ·{" "}
            {project.allowed_origins.length}{" "}
            {project.allowed_origins.length === 1 ? "origin" : "origins"}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-sm text-muted-foreground xl:hidden">
          Environment
        </span>
        <Badge variant="secondary" className="rounded-md capitalize">
          {project.environment}
        </Badge>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-sm text-muted-foreground xl:hidden">
          Collection
        </span>
        <Badge
          variant="outline"
          className={cn(
            "gap-1.5 rounded-md",
            project.enabled
              ? "border-success/20 bg-success-soft text-success"
              : "bg-muted text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "size-1.5 rounded-full",
              project.enabled ? "bg-success" : "bg-muted-foreground",
            )}
          />
          {project.enabled ? "Enabled" : "Paused"}
        </Badge>
      </div>
      <div className="flex xl:justify-end">
        <Dialog
          open={open}
          onOpenChange={(v) => {
            if (!busy) {
              setOpen(v);
              setLocalError("");
            }
          }}
        >
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" disabled={busy}>
              <Settings2 />
              {canWrite ? "Manage project" : "View project"}
              <ChevronRight className="size-3.5" />
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle className="break-words pe-5">
                {project.name}
              </DialogTitle>
              <DialogDescription className="break-all">
                Project ID: {project.id}
              </DialogDescription>
            </DialogHeader>
            <Tabs defaultValue="settings">
              <TabsList className="mb-5 h-auto! max-w-full flex-wrap justify-start gap-y-1 [&_[data-slot=tabs-trigger]]:h-auto [&_[data-slot=tabs-trigger]]:min-h-9">
                <TabsTrigger value="install">Install & verify</TabsTrigger>
                <TabsTrigger value="settings">Settings</TabsTrigger>
                {canWrite && (
                  <TabsTrigger value="keys">
                    <KeyRound className="size-3.5" />
                    Collection keys
                  </TabsTrigger>
                )}
              </TabsList>
              <TabsContent value="install">
                <Installation
                  key={path}
                  project={project}
                  path={path}
                  canWrite={canWrite}
                  initialKey={revealed ?? ""}
                  onKeyCreated={setRevealed}
                />
              </TabsContent>
              <TabsContent value="settings">
                {canWrite ? (
                  <ProjectForm
                    project={project}
                    busy={busy}
                    onSave={async (body) => {
                      setLocalError("");
                      return run(async () => {
                        try {
                          onUpdate(await api<Project>(path, "PUT", body));
                          setOpen(false);
                        } catch (err) {
                          setLocalError(
                            err instanceof Error
                              ? err.message
                              : "Unable to save project",
                          );
                          throw err;
                        }
                      });
                    }}
                  />
                ) : (
                  <dl className="space-y-4 text-sm">
                    <div>
                      <dt className="font-medium">Allowed origins</dt>
                      <dd className="mt-1 break-all text-muted-foreground">
                        {project.allowed_origins.join(", ") || "None"}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">Client identity fields</dt>
                      <dd className="mt-1 text-muted-foreground">
                        {project.allow_identified ? "Allowed" : "Disabled"}
                      </dd>
                    </div>
                  </dl>
                )}
              </TabsContent>
              {canWrite && (
                <TabsContent value="keys">
                  <CollectionKeys
                    path={path}
                    busy={busy}
                    run={run}
                    revealed={revealed}
                    setRevealed={setRevealed}
                  />
                </TabsContent>
              )}
            </Tabs>
            <MutationError error={localError} />
          </DialogContent>
        </Dialog>
      </div>
    </article>
  );
}

type ProjectBody = Omit<Project, "id">;
export function ProjectForm({
  project,
  busy,
  onSave,
}: {
  project?: Project;
  busy: boolean;
  onSave: (body: ProjectBody) => Promise<boolean>;
}) {
  const id = useId();
  const [identified, setIdentified] = useState(project?.allow_identified ?? false);
  const [email, setEmail] = useState(project?.allow_user_email ?? false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void onSave({
          name: String(data.get("name")).trim(),
          environment: data.get("environment") as Project["environment"],
          allowed_origins: String(data.get("origins"))
            .split(/\r?\n/)
            .map((s) => s.trim().replace(/\/+$/, ""))
            .filter(Boolean),
          events_per_minute: Number(data.get("rate")),
          allow_identified: data.get("identified") === "on",
          allow_user_email: identified && data.get("profile-email") === "on",
          enabled: data.get("enabled") === "on",
        });
      }}
    >
      <fieldset disabled={busy} className="grid min-w-0 gap-5 sm:grid-cols-2">
        <div className="field">
          <Label htmlFor={`${id}-name`}>Project name</Label>
          <Input
            id={`${id}-name`}
            name="name"
            required
            maxLength={100}
            pattern=".*\S.*"
            defaultValue={project?.name}
            placeholder="Main website"
          />
        </div>
        <div className="field">
          <Label htmlFor={`${id}-environment`}>Environment</Label>
          <Select
            name="environment"
            defaultValue={project?.environment ?? "test"}
            disabled={busy}
          >
            <SelectTrigger id={`${id}-environment`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="test">Test</SelectItem>
              <SelectItem value="production">Production</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="field sm:col-span-2">
          <Label htmlFor={`${id}-origins`}>Allowed origins</Label>
          <Textarea
            id={`${id}-origins`}
            name="origins"
            required
            rows={3}
            defaultValue={project?.allowed_origins.join("\n")}
            placeholder="https://example.com"
            aria-describedby={`${id}-origins-hint`}
          />
          <p id={`${id}-origins-hint`} className="hint">
            One origin per line, including https://. Trailing slashes are removed automatically.
          </p>
        </div>
        <div className="field sm:col-span-2">
          <Label htmlFor={`${id}-rate`}>Events per minute</Label>
          <Input
            id={`${id}-rate`}
            name="rate"
            type="number"
            required
            min={1}
            max={1000000}
            defaultValue={project?.events_per_minute ?? 6000}
          />
          <p className="hint">The maximum collection rate for this project.</p>
        </div>
        <div className="space-y-4 rounded-lg border p-4 sm:col-span-2">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor={`${id}-enabled`}>Enable collection</Label>
              <p className="mt-1 hint">
                Accept events from your allowed origins.
              </p>
            </div>
            <Switch
              id={`${id}-enabled`}
              name="enabled"
              defaultChecked={project?.enabled ?? true}
              disabled={busy}
            />
          </div>
          <div className="flex items-center justify-between gap-4 border-t pt-4">
            <div>
              <Label htmlFor={`${id}-identified`}>
                Allow client identity fields
              </Label>
              <p className="mt-1 hint">
                Allow the SDK to send identified user data.
              </p>
            </div>
            <Switch
              id={`${id}-identified`}
              name="identified"
              checked={identified}
              onCheckedChange={(value) => { setIdentified(value); if (!value) setEmail(false); }}
              disabled={busy}
            />
          </div>
          <div className="flex items-center justify-between gap-4 border-t pt-4">
            <div>
              <Label htmlFor={`${id}-profile-email`}>Allow profile email</Label>
              <p className="mt-1 hint">Collect email only when your SDK explicitly sends it with identify. Requires identity collection.</p>
            </div>
            <Switch id={`${id}-profile-email`} name="profile-email" checked={email}
              onCheckedChange={setEmail} disabled={busy || !identified} />
          </div>
        </div>
        <div className="flex justify-end border-t pt-4 sm:col-span-2">
          <Button disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {project ? "Save settings" : "Create project"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
