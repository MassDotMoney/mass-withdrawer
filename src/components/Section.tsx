import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';

/** A numbered step of the page. */
export function Section({
  step,
  title,
  description,
  aside,
  children,
  className,
  id,
}: {
  step?: number;
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cn('flex scroll-mt-20 flex-col gap-4', className)}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-start gap-3">
          {step !== undefined && (
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-face border-2 border-border bg-accent font-title text-label-lg text-font-on-accent">
              {step}
            </span>
          )}
          <div className="flex flex-col gap-1">
            <h2 className="font-title text-title-md uppercase">{title}</h2>
            {description && <p className="max-w-[720px] text-body-md text-font-variant">{description}</p>}
          </div>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}
