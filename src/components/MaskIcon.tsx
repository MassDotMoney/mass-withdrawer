import type { CSSProperties } from 'react';

import { cn } from '@/lib/cn';

/** A single-color SVG (Mass wordmarks, account glyphs) painted with the text color via CSS mask. */
export function MaskIcon({ src, className, ratio = 1 }: { src: string; className?: string; ratio?: number }) {
  const style: CSSProperties = {
    WebkitMaskImage: `url("${src}")`,
    maskImage: `url("${src}")`,
    WebkitMaskSize: 'contain',
    maskSize: 'contain',
    WebkitMaskRepeat: 'no-repeat',
    maskRepeat: 'no-repeat',
    WebkitMaskPosition: 'center',
    maskPosition: 'center',
    aspectRatio: String(ratio),
  };
  return <span aria-hidden className={cn('inline-block bg-current', className)} style={style} />;
}
