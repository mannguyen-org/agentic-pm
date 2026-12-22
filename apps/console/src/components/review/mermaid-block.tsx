'use client';

import { useEffect, useId, useState } from 'react';

/**
 * Sơ đồ Mermaid: thư viện chỉ tải khi có sơ đồ (nặng), chế độ strict (không chạy script, không
 * HTML trong nhãn). Lỗi cú pháp thì hiện mã nguồn kèm thông báo.
 */
export function MermaidBlock({ code }: { code: string }) {
  const id = `mmd-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { default: mermaid } = await import('mermaid');
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral' });
        const out = await mermaid.render(id, code);
        if (alive) setSvg(out.svg);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [code, id]);

  if (svg) {
    return (
      <div
        role="img"
        aria-label="Sơ đồ Mermaid"
        className="overflow-x-auto rounded-2xl bg-white/80 p-3 [&_svg]:mx-auto [&_svg]:max-w-full"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {failed ? (
        <p className="m-0 text-xs text-tone-red-fg">Không vẽ được sơ đồ, hiện mã nguồn.</p>
      ) : null}
      <pre className="m-0 overflow-x-auto rounded-2xl bg-white/80 p-3 font-mono text-[12.5px]">
        {code}
      </pre>
    </div>
  );
}
