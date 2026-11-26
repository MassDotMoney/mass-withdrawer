import type { HTMLAttributes } from 'react';

import { cn } from '@/lib/cn';

// Mass card surface: 2px border on `bg-surface`, radius 16.
export const cardClass = 'rounded-card border-2 border-border bg-surface';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(cardClass, className)} {...props} />;
}
