import { Brand } from "./brand";

export function LoadingRows({ label, rows = 2 }: { label: string; rows?: number }) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="skeleton-stack">
        {Array.from({ length: rows }, (_, index) => (
          <div className="skeleton-row" key={index}>
            <span className="skeleton-block h-9 w-9 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="skeleton-block h-3 w-3/5 rounded" />
              <div className="skeleton-block h-2.5 w-2/5 rounded" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WorkspaceLoading() {
  return (
    <main className="genie-workspace" aria-label="Loading Twiggy">
      <header className="workspace-header"><Brand /></header>
      <div className="workspace-body">
        <div className="grid min-h-0 grid-rows-[1fr_auto]" role="status">
          <span className="sr-only">Opening Twiggy…</span>
          <div aria-hidden="true" className="mx-auto grid w-full max-w-xl content-center justify-items-center gap-4 px-6">
            <div className="skeleton-block h-16 w-16 rounded-2xl" />
            <div className="skeleton-block h-10 w-4/5 rounded-xl" />
            <div className="skeleton-block h-4 w-3/5 rounded" />
            <div className="mt-3 grid w-full grid-cols-2 gap-2">
              {[1, 2, 3].map((row) => <div className="skeleton-block h-12 rounded-xl" key={row} />)}
            </div>
          </div>
          <div aria-hidden="true" className="composer-dock"><div className="skeleton-block h-14 rounded-2xl" /></div>
        </div>
        <div aria-hidden="true" className="hidden min-h-0 flex-col gap-3 border-l border-border bg-card p-5 lg:flex">
          <div className="skeleton-block h-12 rounded-xl" />
          <div className="skeleton-block h-20 rounded-xl" />
        </div>
      </div>
    </main>
  );
}
