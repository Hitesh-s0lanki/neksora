"use client";
import { UserButton } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  FolderKanban,
  Globe2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import { api, type Member, type Organization, type Project } from "@/lib/api";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
} from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { Empty, DashboardSkeleton, MutationError } from "./dashboard/shared";
import { ProjectCard, ProjectForm } from "./dashboard/project-card";
import { Members } from "./dashboard/members";
import { IncomingInvitations } from "./dashboard/invitations";
import {
  AnalyticsWorkspace,
  AnalyticsNavigation,
  ProjectSwitcher,
  analyticsViews,
  type AnalyticsView,
} from "./dashboard/analytics";

type Section = "projects" | "members" | "analytics";
const sections = [
  { id: "analytics", label: "Analytics", icon: Activity },
  { id: "members", label: "Members & access", icon: Users },
] as const;

export function Dashboard() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [selected, setSelected] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [initialLoading, setInitialLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<Section>("analytics");
  const [projectId, setProjectId] = useState("");
  const [analyticsView, setAnalyticsView] = useState<AnalyticsView>("reports");
  const [query, setQuery] = useState("");
  const [environment, setEnvironment] = useState("all");
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const org = organizations.find((item) => item.id === selected);
  const canWrite = org?.role === "owner" || org?.role === "admin";
  const project = projects.find((item) => item.id === projectId) ?? projects[0];
  const activeView = analyticsView === "privacy" && !canWrite ? "reports" : analyticsView;
  const base = `organizations/${selected}`;
  const loading = initialLoading || dataLoading;

  useEffect(() => {
    let active = true;
    setInitialLoading(true);
    setError("");
    api<Organization[]>("organizations")
      .then((items) => {
        if (active) {
          setOrganizations(items);
          setSelected((old) =>
            items.some((item) => item.id === old) ? old : (items[0]?.id ?? ""),
          );
        }
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setInitialLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);

  useEffect(() => {
    setProjects([]);
    setProjectId("");
    setAnalyticsView("reports");
    setMembers([]);
    setDataLoaded(false);
    setNotice("");
    setQuery("");
    setEnvironment("all");
    if (!selected) {
      setDataLoading(false);
      return;
    }
    let active = true;
    setDataLoading(true);
    setError("");
    Promise.all([
      api<Project[]>(`${base}/projects`),
      api<Member[]>(`${base}/memberships`),
    ])
      .then(([p, m]) => {
        if (active) {
          setProjects(p);
          setMembers(m);
          setDataLoaded(true);
        }
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setDataLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selected, base, revision]);

  async function run(action: () => Promise<void>) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await action();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const filtered = projects.filter(
    (p) =>
      `${p.name} ${p.allowed_origins.join(" ")}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (environment === "all" || p.environment === environment),
  );
  const navigation = (mobile = false) => (
    <nav
      aria-label={
        mobile ? "Mobile workspace navigation" : "Workspace navigation"
      }
      className={cn("grid gap-1", mobile && "grid-cols-2 gap-2")}
    >
      {sections.map(({ id, label, icon: Icon }) => (
        <div key={id} className={cn(mobile && id === "analytics" && "col-span-2")}>
          <button
            className="nav-item"
            aria-current={section === id && id !== "analytics" ? "page" : undefined}
            onClick={() => {
              setSection(id);
              if (id === "analytics") setAnalyticsView("reports");
              setNotice("");
            }}
          >
            <Icon className="size-4" aria-hidden="true" />
            {mobile && id === "members" ? "Members" : label}
          </button>
          {id === "analytics" && section === "analytics" && (
            <AnalyticsNavigation
              view={activeView}
              onChange={setAnalyticsView}
              canWrite={canWrite}
              mobile={mobile}
            />
          )}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[216px_minmax(0,1fr)]">
      <a
        href="#main-content"
        className="sr-only z-[100] rounded-md bg-card p-3 focus:not-sr-only focus:fixed focus:start-4 focus:top-4"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-e bg-muted/60 px-3 lg:flex">
        <div className="-mx-3 mb-4 flex min-h-[68px] items-center border-b px-5">
          <Brand href="/app" className="[&_img]:h-auto [&_img]:w-[120px]" />
        </div>
        {navigation()}
        <div className="mt-auto border-t py-3">
          <AccountButton />
        </div>
      </aside>
      <div className="min-w-0">
        <header className="border-b bg-card px-5 sm:px-8 lg:px-10">
          <div className="content-width flex min-h-[68px] flex-wrap items-center justify-between gap-3 py-4">
            <div className="lg:hidden">
              <Brand href="/app" />
            </div>
            <div className="order-3 flex w-full min-w-0 flex-wrap items-center gap-3 sm:order-none sm:w-auto sm:flex-1">
              {organizations.length > 1 && (
                <WorkspaceSelect
                  selected={selected}
                  organizations={organizations}
                  disabled={busy || loading}
                  onChange={setSelected}
                  id="appbar-workspace"
                />
              )}
              <ProjectSwitcher
                projects={projects}
                projectId={project?.id ?? ""}
                onChange={setProjectId}
                onCreateWorkspace={() => setWorkspaceOpen(true)}
                onManageProjects={() => setSection("projects")}
                disabled={busy || loading}
              />
              <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
                <h1 className="font-medium">
                  {section === "projects" ? "Project settings" : sections.find((s) => s.id === section)?.label}
                </h1>
                {section === "analytics" && (
                  <>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="text-muted-foreground" aria-current="page">
                      {analyticsViews.find((item) => item.id === activeView)?.label}
                    </span>
                  </>
                )}
              </nav>
            </div>
            <div className="flex items-center gap-2 sm:gap-3">
              <Badge
                variant="outline"
                className="hidden gap-1.5 bg-background capitalize sm:inline-flex"
              >
                <ShieldCheck className="size-3" aria-hidden="true" />
                {org?.role ?? "Getting started"}
              </Badge>
              <div className="lg:hidden">
                <AccountButton compact />
              </div>
            </div>
          </div>
          <div className="space-y-3 pb-4 lg:hidden">
            <div className="space-y-3">
              {navigation(true)}

            </div>
          </div>
        </header>
        <main
          id="main-content"
          className="content-width px-5 py-7 sm:px-8 lg:px-10"
        >
          {section !== "analytics" && (
            <div className="mb-8 flex flex-wrap items-center justify-between gap-5">
              <div>
                <h2 className="text-[28px] font-semibold tracking-tight">
                  {section === "projects"
                    ? "All projects"
                    : "Members & access"}
                </h2>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
                  {section === "projects"
                    ? "A home for your websites, collection settings, and keys."
                    : "Bring your team together. Keep access in the right hands."}
                </p>
              </div>
              {section === "projects" && selected && canWrite && (
                <Button
                  disabled={busy || loading || !dataLoaded}
                  onClick={() => setProjectOpen(true)}
                >
                  <Plus />
                  Create project
                </Button>
              )}

            </div>
          )}
          <div role="alert" className={error ? "mb-6" : "sr-only"}>
            {error && (
              <Alert variant="destructive">
                <CircleHelp />
                <AlertTitle>Unable to complete the request</AlertTitle>
                <AlertDescription>
                  <p>{error}</p>
                  <p>
                    Check your connection and workspace access, then try again.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2 w-fit"
                    disabled={busy || loading}
                    onClick={() => setRevision((v) => v + 1)}
                  >
                    <RefreshCw />
                    Reload workspace
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </div>
          <div role="status" className={notice ? "mb-6" : "sr-only"}>
            {notice && (
              <Alert
                role="presentation"
                className="border-success/20 bg-success-soft text-success"
              >
                <CheckCircle2 />
                <AlertDescription className="text-success">
                  {notice}
                </AlertDescription>
              </Alert>
            )}
          </div>
          <IncomingInvitations onAccepted={() => setRevision((v) => v + 1)} />
          {loading ? (
            <DashboardSkeleton />
          ) : selected && dataLoaded ? (
            <>
              {section !== "analytics" && (
                <div
                  className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted-foreground"
                  aria-label="Workspace summary"
                >
                  <span className="inline-flex items-center gap-2">
                    <FolderKanban className="size-4" aria-hidden="true" />
                    <strong className="font-medium text-foreground tabular-nums">
                      {projects.length}
                    </strong>{" "}
                    projects
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <Activity className="size-4" aria-hidden="true" />
                    <strong className="font-medium text-foreground tabular-nums">
                      {projects.filter((p) => p.enabled).length}
                    </strong>{" "}
                    collection enabled
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <Users className="size-4" aria-hidden="true" />
                    <strong className="font-medium text-foreground tabular-nums">
                      {members.length}
                    </strong>{" "}
                    members
                  </span>
                </div>
              )}
              {section === "analytics" ? (
                <AnalyticsWorkspace
                  key={selected}
                  projects={projects}
                  projectId={project?.id ?? ""}
                  view={activeView}
                  base={base}
                  canWrite={canWrite}
                  onCreateProject={() => setProjectOpen(true)}
                  isOwner={org?.role === "owner"}
                />
              ) : section === "projects" ? (
                <>
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold">Projects</h2>
                      <Badge variant="secondary" className="tabular-nums">
                        {projects.length}
                      </Badge>
                    </div>
                    <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
                      <div className="relative min-w-0 sm:w-60">
                        <Search
                          className="pointer-events-none absolute start-3 top-3 size-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <Input
                          aria-label="Search projects"
                          placeholder="Search projects…"
                          className="h-10 bg-card ps-9"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      </div>
                      <Select
                        value={environment}
                        onValueChange={setEnvironment}
                      >
                        <SelectTrigger
                          aria-label="Filter by environment"
                          className="h-10! w-full bg-card sm:w-auto"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All environments</SelectItem>
                          <SelectItem value="production">Production</SelectItem>
                          <SelectItem value="test">Test</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div
                    className={cn(
                      filtered.length > 0 &&
                        "overflow-hidden rounded-xl border bg-card shadow-xs",
                    )}
                  >
                    {filtered.length > 0 && (
                      <div
                        aria-hidden="true"
                        className="hidden grid-cols-[minmax(0,1fr)_112px_160px_180px] gap-5 bg-muted/70 px-5 py-3 text-sm font-medium text-muted-foreground xl:grid"
                      >
                        <span>Project</span>
                        <span>Environment</span>
                        <span>Collection</span>
                        <span className="text-end">Actions</span>
                      </div>
                    )}
                    <div className="project-list">
                      {filtered.map((project) => (
                        <ProjectCard
                          key={`${selected}:${project.id}`}
                          project={project}
                          base={base}
                          canWrite={canWrite}
                          busy={busy}
                          run={run}
                          onUpdate={(updated) => {
                            setProjects((old) =>
                              old.map((p) =>
                                p.id === updated.id ? updated : p,
                              ),
                            );
                            setNotice("Project settings saved.");
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  {!filtered.length && (
                    <Empty
                      icon={FolderKanban}
                      title={
                        projects.length
                          ? "No matching projects"
                          : "Your next project starts here"
                      }
                      description={
                        projects.length
                          ? "Try a different name or clear your filters."
                          : "Create a project, add your website origin, and generate a collection key."
                      }
                    >
                      {projects.length ? (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setQuery("");
                            setEnvironment("all");
                          }}
                        >
                          Clear filters
                        </Button>
                      ) : canWrite ? (
                        <Button onClick={() => setProjectOpen(true)}>
                          <Plus />
                          Create your first project
                        </Button>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          Ask a workspace owner or admin to create a project.
                        </p>
                      )}
                    </Empty>
                  )}
                  <div className="mt-6 flex items-start gap-2.5 rounded-lg border border-dashed px-4 py-3.5 text-xs leading-relaxed text-muted-foreground">
                    <ShieldCheck
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <p>
                      Collection keys are for your browser SDK. Manage your
                      allowed origins and collection settings inside each
                      project.
                    </p>
                  </div>
                </>
              ) : (
                <Members
                  key={selected}
                  org={org!}
                  onRefresh={() => setRevision((v) => v + 1)}
                />
              )}
            </>
          ) : (
            !error && (
              <Empty
                icon={Globe2}
                title="A workspace for what comes next"
                description="Keep your projects and team together. Create your first workspace to get started."
              >
                <Button onClick={() => setWorkspaceOpen(true)}>
                  <Plus />
                  Create workspace
                </Button>
              </Empty>
            )
          )}
        </main>
      </div>
      <Dialog
        open={workspaceOpen}
        onOpenChange={(open) => {
          if (!busy) setWorkspaceOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a workspace</DialogTitle>
            <DialogDescription>
              A workspace keeps your projects and team together.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              const name = String(
                new FormData(e.currentTarget).get("name"),
              ).trim();
              void run(async () => {
                const created = await api<Organization>(
                  "organizations",
                  "POST",
                  { name },
                );
                setOrganizations((old) => [...old, created]);
                setSelected(created.id);
                setWorkspaceOpen(false);
                setSection("analytics");
              });
            }}
          >
            <div className="field">
              <Label htmlFor="workspace-name">Workspace name</Label>
              <Input
                id="workspace-name"
                name="name"
                required
                maxLength={100}
                pattern=".*\S.*"
                placeholder="Acme"
                disabled={busy}
              />
            </div>
            <div className="flex flex-wrap justify-end gap-3">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setWorkspaceOpen(false)}
              >
                Cancel
              </Button>
              <Button disabled={busy}>
                {busy && <Loader2 className="animate-spin" />}Create workspace
              </Button>
            </div>
          </form>
          <MutationError error={error} />
        </DialogContent>
      </Dialog>
      <Dialog
        open={projectOpen}
        onOpenChange={(open) => {
          if (!busy) setProjectOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Create a project</DialogTitle>
            <DialogDescription>
              Add your website and choose how it collects events.
            </DialogDescription>
          </DialogHeader>
          <ProjectForm
            busy={busy}
            onSave={(body) =>
              run(async () => {
                const created = await api<Project>(
                  `${base}/projects`,
                  "POST",
                  body,
                );
                setProjects((old) => [...old, created]);
                setProjectOpen(false);
                setNotice(
                  "Project created. Open its collection keys to generate a key.",
                );
              })
            }
          />
          <MutationError error={error} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AccountButton({ compact = false }: { compact?: boolean }) {
  return (
    <UserButton
      showName={!compact}
      appearance={{
        elements: {
          rootBox: { width: compact ? "auto" : "100%" },
          userButtonTrigger: {
            width: compact ? "36px" : "100%",
            minHeight: compact ? "36px" : "44px",
            padding: compact ? "4px" : "8px",
            borderRadius: "8px",
          },
          userButtonBox: {
            width: "100%",
            flexDirection: "row-reverse",
            justifyContent: "flex-end",
            gap: "10px",
          },
          userButtonAvatarBox: { width: "28px", height: "28px", flexShrink: 0 },
          userButtonOuterIdentifier: {
            minWidth: 0,
            flex: 1,
            padding: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            textAlign: "start",
            fontSize: "13px",
            fontWeight: 500,
          },
        },
      }}
    />
  );
}

function WorkspaceSelect({
  selected,
  organizations,
  disabled,
  onChange,
  id,
}: {
  selected: string;
  organizations: Organization[];
  disabled: boolean;
  onChange: (value: string) => void;
  id: string;
}) {
  return (
    <Select
      value={selected}
      onValueChange={onChange}
      disabled={disabled || !organizations.length}
    >
      <SelectTrigger
        id={id}
        aria-label="Workspace"
        className="h-9 min-h-9! w-full min-w-0 bg-card sm:w-40"
      >
        <SelectValue placeholder="No workspaces yet" />
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[calc(100vw-2rem)]">
        {organizations.map((item) => (
          <SelectItem key={item.id} value={item.id}>
            {item.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
