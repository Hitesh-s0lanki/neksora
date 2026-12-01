"use client";
import { ArrowDownToLine, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function BrandKit() {
  return (
    <div className="space-y-6">
      <div className="grid gap-5 sm:grid-cols-2">
        <BrandAsset
          title="Primary signature"
          description="For light backgrounds"
          src="/brand/logo-dark.svg"
          file="logo-dark.svg"
        />
        <BrandAsset
          title="Reversed signature"
          description="For dark backgrounds"
          src="/brand/logo-white.svg"
          file="logo-white.svg"
          dark
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-3">
        <BrandAsset
          title="App icon"
          description="1024 × 1024 PNG"
          src="/brand/app-icon.svg"
          file="app-icon-1024.png"
          icon
        />
        <BrandAsset
          title="Standalone mark"
          description="Transparent SVG"
          src="/brand/mark-primary.svg"
          file="mark-primary.svg"
          icon
        />
        <Card className="gap-0 overflow-hidden py-0 shadow-none">
          <div className="flex h-44 items-end bg-primary p-5 text-white">
            <span className="text-sm font-medium">Neksora indigo</span>
          </div>
          <CardContent className="p-5">
            <h2 className="text-sm font-semibold">Primary color</h2>
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              #4F46E5
            </p>
          </CardContent>
        </Card>
      </div>
      <Card className="gap-0 overflow-hidden py-0 shadow-none">
        <img
          src="/brand/social-preview.png"
          alt="Neksora social sharing preview with the indigo N mark and wordmark"
          width={1200}
          height={630}
          className="w-full"
        />
        <CardContent className="flex flex-wrap items-center justify-between gap-3 border-t p-5">
          <div>
            <h2 className="text-sm font-semibold">Ready to share</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Social preview · 1200 × 630 PNG
            </p>
          </div>
          <Button asChild variant="outline">
            <a href="/brand/social-preview.png" download>
              <ArrowDownToLine />
              Download preview
            </a>
          </Button>
        </CardContent>
      </Card>
      <div className="flex items-start gap-3 rounded-xl border bg-card p-5">
        <CheckCircle2
          className="mt-0.5 size-5 shrink-0 text-primary"
          aria-hidden="true"
        />
        <div>
          <h2 className="text-sm font-semibold">
            The complete kit, in one download
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Horizontal and stacked logos, transparent marks, light and dark
            variants, app icons, favicons, social artwork, and usage notes. SVG
            sources and PNG exports included.
          </p>
        </div>
      </div>
    </div>
  );
}
function BrandAsset({
  title,
  description,
  src,
  file,
  dark,
  icon,
}: {
  title: string;
  description: string;
  src: string;
  file: string;
  dark?: boolean;
  icon?: boolean;
}) {
  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-none">
      <div
        className={cn(
          "flex h-44 items-center justify-center px-8",
          dark ? "bg-foreground" : "bg-card",
        )}
      >
        <img
          src={src}
          alt={title}
          width={icon ? 76 : 225}
          height={icon ? 76 : 52}
          className={cn("max-w-full object-contain", icon && "max-h-20")}
        />
      </div>
      <CardContent className="flex items-center justify-between gap-2 border-t p-5">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        </div>
        <Button variant="ghost" size="icon" asChild>
          <a
            href={`/brand/${file}`}
            download
            aria-label={`Download ${title.toLowerCase()}`}
          >
            <ArrowDownToLine />
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}
