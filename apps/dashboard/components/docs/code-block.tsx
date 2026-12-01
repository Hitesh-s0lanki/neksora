"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CodeBlock({ code, label }: { code: string; label: string }) {
  const [status, setStatus] = useState("");

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted px-4 py-2">
        <span className="text-sm font-medium">{label}</span>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Copy ${label}`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setStatus("Copied to clipboard.");
            } catch {
              setStatus("Select the code below and copy it manually.");
            }
          }}
        >
          {status === "Copied to clipboard." ? <Check /> : <Copy />}
          {status === "Copied to clipboard." ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre tabIndex={0} aria-label={label} className="max-w-full overflow-x-auto bg-[#18181b] p-5 text-sm leading-7 text-zinc-100">
        <code>{code}</code>
      </pre>
      <p role="status" className={status ? "border-t px-4 py-2 text-sm text-muted-foreground" : "sr-only"}>
        {status}
      </p>
    </div>
  );
}
