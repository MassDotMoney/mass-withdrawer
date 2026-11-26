import { forwardRef, type ButtonHTMLAttributes } from 'react';

import { cn } from '@/lib/cn';

// The Mass bevelled button: a `bg-border` base
// showing 4px under a face with a 2px border. The face sinks when pressed.
export type ButtonVariant = 'accent' | 'surface' | 'ghost' | 'danger' | 'warning' | 'surface-accent';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  faceClassName?: string;
}

const BG: Record<ButtonVariant, string> = {
  accent: 'bg-accent group-hover/button:bg-accent-active',
  warning: 'bg-warning group-hover/button:bg-warning-active',
  danger: 'bg-danger group-hover/button:bg-danger-active',
  surface: 'bg-surface group-hover/button:bg-surface-variant',
  'surface-accent': 'bg-surface group-hover/button:bg-surface-variant',
  ghost: 'bg-transparent group-hover/button:bg-surface-muted',
};

const TEXT: Record<ButtonVariant, string> = {
  accent: 'text-font-on-accent',
  warning: 'text-black',
  danger: 'text-black',
  surface: 'text-font',
  'surface-accent': 'text-accent',
  ghost: 'text-accent',
};

const SIZE: Record<ButtonSize, { outer: string; face: string }> = {
  sm: { outer: 'min-h-9', face: 'text-label-md px-3' },
  md: { outer: 'min-h-[42px]', face: 'text-label-md px-4' },
  lg: { outer: 'min-h-[50px]', face: 'text-label-lg px-5' },
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'accent', size = 'md', faceClassName, className, disabled, type = 'button', children, ...rest }, ref) => {
    const transparent = variant === 'ghost';
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled}
        {...rest}
        className={cn(
          'group/button inline-flex h-fit shrink-0 cursor-pointer whitespace-nowrap rounded-button pb-[4px] disabled:cursor-not-allowed',
          !transparent && 'bg-border',
          SIZE[size].outer,
          className,
        )}
      >
        <span
          className={cn(
            'relative flex min-w-0 flex-1 items-center justify-center gap-2 rounded-face border-2 font-title uppercase transition-[transform,background-color] [&_svg]:size-4 [&_svg]:shrink-0',
            transparent ? 'border-transparent' : 'border-border',
            SIZE[size].face,
            TEXT[variant],
            !disabled && [BG[variant], 'group-active/button:translate-y-[1.5px]'],
            disabled && 'bg-surface-disabled text-font-disabled',
            faceClassName,
          )}
        >
          {children}
        </span>
      </button>
    );
  },
);
Button.displayName = 'Button';

/** Square icon button with the same bevel. */
export const IconButton = forwardRef<HTMLButtonElement, ButtonProps>(({ className, faceClassName, ...props }, ref) => (
  <Button ref={ref} {...props} className={cn('min-h-9', className)} faceClassName={cn('px-0 size-9', faceClassName)} />
));
IconButton.displayName = 'IconButton';
