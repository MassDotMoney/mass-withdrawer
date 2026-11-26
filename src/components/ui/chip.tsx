import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { cn } from '@/lib/cn';

// Bevelled chip: used for toggles such as networks. Active = accent text on the
// accent surface. Replaces dropdowns: every option stays visible.
export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  leading?: ReactNode;
}

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(({ active, leading, className, children, type = 'button', ...rest }, ref) => (
  <button
    ref={ref}
    type={type}
    aria-pressed={active}
    {...rest}
    className={cn(
      'group/chip inline-flex shrink-0 cursor-pointer rounded-button bg-border pb-[3px] disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
  >
    <span
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-face border-2 px-2.5 text-label-md transition-[transform,background-color] group-active/chip:translate-y-px [&_img]:size-4',
        active
          ? 'border-accent-muted bg-surface-accent text-accent'
          : 'border-border bg-surface text-font-variant group-hover/chip:bg-surface-variant',
      )}
    >
      {leading}
      {children}
    </span>
  </button>
));
Chip.displayName = 'Chip';
