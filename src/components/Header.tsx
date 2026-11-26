import { Code } from 'lucide-react';

import { REPO_URL } from '@/config/mass';

export function Header({ right }: { right?: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-40 border-b-2 border-border bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between gap-3 px-4">
        <div className="flex items-center gap-2.5">
          <img src={`${import.meta.env.BASE_URL}mascot.png`} alt="" className="size-8" draggable={false} />
          <span className="font-title text-title-sm uppercase tracking-tight">Mass</span>
          <span className="rounded-full border-2 border-border px-2 py-0.5 text-label-sm text-font-variant">Withdrawer</span>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-label-md text-font-variant hover:bg-surface-muted hover:text-font sm:flex"
          >
            <Code className="size-4" /> Source code
          </a>
          {right}
        </div>
      </div>
    </header>
  );
}
