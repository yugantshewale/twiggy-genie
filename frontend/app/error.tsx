"use client";

import { RotateCcw } from "lucide-react";
import { Brand } from "@/components/brand";

export default function WorkspaceError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid min-h-svh max-w-md content-center gap-5 p-6">
      <Brand />
      <div role="alert">
        <h1 className="text-2xl font-extrabold tracking-tight">Genie hit a snag.</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Try opening the workspace again. Check Orders before retrying any checkout that was interrupted.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button-primary" onClick={retry}>
          <RotateCcw size={16} aria-hidden="true" /> Try again
        </button>
        <button type="button" className="button-secondary" onClick={() => window.location.reload()}>Reload Twiggy</button>
      </div>
    </main>
  );
}
