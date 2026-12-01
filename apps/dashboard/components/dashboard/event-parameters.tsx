"use client";

export function parameterValue(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function EventParameters({ properties, compact = false }: {
  properties: Record<string, unknown>;
  compact?: boolean;
}) {
  const entries = Object.entries(properties);
  if (!entries.length) return <p className="text-xs text-muted-foreground">No custom parameters</p>;
  if (compact) return <div className="flex min-w-0 flex-wrap gap-1.5">
    {entries.slice(0, 3).map(([key, value]) => <span key={key} className="inline-flex max-w-full min-w-0 gap-1 rounded-md border border-border/60 bg-background/80 px-2 py-1 text-xs">
      <span className="max-w-32 shrink-0 truncate text-muted-foreground" title={key}>{key}:</span>
      <span className="min-w-0 truncate font-medium tabular-nums" title={parameterValue(value)}>{parameterValue(value)}</span>
    </span>)}
    {entries.length > 3 && <span className="self-center text-xs text-muted-foreground">+{entries.length - 3} more</span>}
  </div>;
  return <dl className="grid min-w-0 gap-x-6 gap-y-4 sm:grid-cols-2">
    {entries.map(([key, value]) => <div key={key} className="min-w-0">
      <dt className="break-all text-xs text-muted-foreground">{key}</dt>
      <dd className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all text-sm">
        {typeof value === "object" && value !== null ? JSON.stringify(value, null, 2) : parameterValue(value)}
      </dd>
    </div>)}
  </dl>;
}
