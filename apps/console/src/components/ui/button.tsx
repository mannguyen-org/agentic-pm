import { cva, type VariantProps } from 'class-variance-authority';
import Link from 'next/link';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Icon, type IconName } from './icon';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap no-underline transition-colors cursor-pointer disabled:cursor-not-allowed aria-disabled:cursor-not-allowed',
  {
    variants: {
      variant: {
        primary:
          'border border-white/35 bg-linear-to-b from-[#3b98ff] to-[#0a6cff] text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.55),0_6px_16px_rgb(10_108_255/0.32)] hover:from-[#2f8cff] hover:to-[#075fe0]',
        glass: 'glass text-ink hover:bg-white/80',
        tinted: 'border border-[#0a6cff]/30 bg-white/70 text-tone-blue-fg hover:bg-white/90',
        danger: 'border border-[#ff3b30]/30 bg-white/70 text-tone-red-fg hover:bg-white/90',
      },
      size: {
        sm: 'min-h-9 px-3 text-[13px]',
        md: 'min-h-11 px-[18px] text-sm',
        lg: 'min-h-[50px] px-5 text-base',
      },
    },
    defaultVariants: { variant: 'glass', size: 'md' },
  },
);

const DISABLED = 'border-transparent bg-[rgb(60_60_67/0.12)] bg-none text-[#6b6c74] shadow-none';

type Common = VariantProps<typeof buttonVariants> & {
  icon?: IconName;
  className?: string;
  children: ReactNode;
};

export type ButtonProps = Common &
  (
    | ({ href?: undefined } & ButtonHTMLAttributes<HTMLButtonElement>)
    | { href: string; disabled?: boolean }
  );

/** Nút viên thuốc Liquid Glass. Có `href` thì là link (điều hướng), không thì là <button>. */
export function Button(props: ButtonProps) {
  const { variant, size, icon, className, children } = props;
  const cls = cn(buttonVariants({ variant, size }), props.disabled && DISABLED, className);
  const content = (
    <>
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </>
  );
  if (props.href !== undefined) {
    if (props.disabled) {
      return (
        <a role="link" aria-disabled="true" className={cls}>
          {content}
        </a>
      );
    }
    return (
      <Link href={props.href} className={cls}>
        {content}
      </Link>
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { variant: _v, size: _s, icon: _i, className: _c, children: _ch, type, ...rest } = props;
  return (
    <button type={type ?? 'button'} {...rest} className={cls}>
      {content}
    </button>
  );
}
