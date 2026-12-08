import type { JSX } from 'preact';

/**
 * Two glazed pieces (as discs) standing on a light and a dark square of the current board:
 * a preview of exactly the colours the 3D pieces will take there.
 */
export function PieceSwatch({ white, black, light, dark, size = 'md' }: { white: string; black: string; light: string; dark: string; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <span
      class={`piece-swatch piece-swatch-${size}`}
      aria-hidden="true"
      style={{ '--sq-light': light, '--sq-dark': dark, '--glaze-w': white, '--glaze-b': black } as Record<string, string>}
    >
      <span class="piece-swatch-sq is-light">
        <span class="piece-swatch-glaze is-white" />
      </span>
      <span class="piece-swatch-sq is-dark">
        <span class="piece-swatch-glaze is-black" />
      </span>
    </span>
  );
}
