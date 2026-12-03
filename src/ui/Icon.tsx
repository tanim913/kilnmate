import type { JSX } from 'preact';

import type { IconNode } from 'lucide';

/** Renders a lucide icon node as inline SVG (one stroke weight across the app). */
export function Icon({ node, size = 16, stroke = 1.8, class: cls }: { node: IconNode; size?: number; stroke?: number; class?: string }): JSX.Element {
  return (
    <svg
      class={cls}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={stroke}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {node.map(([tag, attrs], i) => {
        const Tag = tag as unknown as 'path';
        return <Tag key={i} {...(attrs as Record<string, string>)} />;
      })}
    </svg>
  );
}
