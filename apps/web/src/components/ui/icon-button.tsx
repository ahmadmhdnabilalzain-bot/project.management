import type { ReactNode } from 'react';
import { Button, type ButtonProps } from './button';
import { cx } from './class-names';

export interface IconButtonProps extends Omit<
  ButtonProps,
  'children' | 'aria-label' | 'aria-labelledby' | 'size'
> {
  /** Required: an icon-only control has no other accessible name. Pass translated text. */
  readonly label: string;
  readonly icon: ReactNode;
}

export function IconButton({
  label,
  icon,
  variant = 'ghost',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <Button {...rest} variant={variant} aria-label={label} className={cx('size-11 p-0', className)}>
      {icon}
    </Button>
  );
}
