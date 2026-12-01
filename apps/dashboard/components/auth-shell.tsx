import type { ReactNode } from "react";
import { FolderKanban, KeyRound, Users } from "lucide-react";
import { Brand } from "@/components/brand";

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <aside className="relative hidden flex-col overflow-hidden border-e bg-card p-12 lg:flex xl:p-16">
        <Brand />
        <div className="my-auto py-16">
          <img
            src="/brand/app-icon.svg"
            alt=""
            width={88}
            height={88}
            className="mb-8"
          />
          <h1 className="max-w-md text-4xl font-semibold leading-tight tracking-tight">
            Customer intelligence
            <br />
            starts here.
          </h1>
          <p className="mt-5 max-w-sm text-base leading-relaxed text-muted-foreground">
            A home for your websites, collection settings, and team.
          </p>
          <div className="mt-10 grid max-w-sm gap-5">
            {[
              [FolderKanban, "Keep every project in one place"],
              [KeyRound, "Manage collection keys and origins"],
              [Users, "Give your team the right access"],
            ].map(([Icon, text]) => {
              const ItemIcon = Icon as typeof Users;
              return (
                <div
                  key={String(text)}
                  className="flex items-center gap-3 text-sm"
                >
                  <span className="rounded-lg bg-accent p-2 text-primary">
                    <ItemIcon className="size-4" aria-hidden="true" />
                  </span>
                  {String(text)}
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          neksora / Workspace console
        </p>
      </aside>
      <main className="flex min-w-0 flex-col items-center justify-center px-4 py-10 sm:px-8">
        <Brand className="mb-8 lg:hidden" />
        <div className="w-full max-w-[400px] [&_.cl-rootBox]:w-full [&_.cl-cardBox]:w-full [&_.cl-card]:w-full">
          {children}
        </div>
      </main>
    </div>
  );
}
