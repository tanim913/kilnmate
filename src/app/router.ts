import { signal } from '@preact/signals';

export interface Route {
  /** e.g. ['play', 'bot'] for #/play/bot */
  parts: string[];
  query: URLSearchParams;
  raw: string;
}

function parse(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return {
    parts: path.split('/').filter(Boolean).map(decodeURIComponent),
    query: new URLSearchParams(qs || ''),
    raw,
  };
}

export const route = signal<Route>(parse(location.hash));

window.addEventListener('hashchange', () => {
  route.value = parse(location.hash);
});

export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  const target = path.startsWith('#') ? path : `#${path.startsWith('/') ? path : `/${path}`}`;
  if (opts.replace) {
    history.replaceState(null, '', target);
    route.value = parse(target);
  } else if (location.hash !== target) {
    location.hash = target;
  } else {
    route.value = parse(target);
  }
}

export function href(path: string): string {
  return `#${path.startsWith('/') ? path : `/${path}`}`;
}
