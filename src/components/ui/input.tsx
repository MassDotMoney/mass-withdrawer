import { forwardRef, type InputHTMLAttributes } from 'react';

import { cn } from '@/lib/cn';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    spellCheck={false}
    autoComplete="off"
    {...props}
    className={cn(
      'h-12 w-full rounded-button border-2 border-border bg-input px-4 text-body-lg text-font placeholder:text-font-disabled focus:border-font-muted focus:outline-none',
      className,
    )}
  />
));
Input.displayName = 'Input';
