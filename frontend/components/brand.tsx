import Image from "next/image";

export function Brand() {
  return (
    <div className="flex min-h-9 shrink-0 items-center gap-2">
      <Image src="/icon.svg" alt="" width={36} height={36} className="shrink-0" unoptimized />
      <span className="brand-word text-lg font-bold tracking-tight">twiggy<span aria-hidden="true" className="text-accent-ink">.</span></span>
      <span className="brand-genie border-l border-border pl-2 text-xs text-muted-foreground">Genie</span>
    </div>
  );
}
