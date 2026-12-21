'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './icon';

/** Hộp thoại kính: Esc hoặc bấm nền để đóng, focus vào hộp khi mở. */
export function Dialog({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-[rgb(28_28_30/0.28)] p-3 md:items-center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        tabIndex={-1}
        className="glass flex max-h-[88vh] w-full max-w-[560px] flex-col gap-4 overflow-y-auto rounded-[26px] bg-white/90 px-6 py-5 outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="dialog-title" className="m-0 text-lg font-bold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex size-9 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-ink-2 hover:bg-white"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        {children}
        {footer ? <div className="flex flex-wrap justify-end gap-2.5">{footer}</div> : null}
      </div>
    </div>
  );
}
