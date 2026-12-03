import { useEffect } from 'preact/hooks';
import { railContent, sceneRef, stageBackground, stageInsets } from '../app/store';

/**
 * Declares how a view uses the 3D stage: which edges are covered by docked UI (px),
 * whether it covers the stage (background render rate) and the showcase orbit.
 */
export function useStage(opts: { right?: number; left?: number; bottom?: number; background?: boolean; attract?: boolean; interactive?: boolean }, deps: unknown[] = []): void {
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 920px)').matches;
    stageInsets.value = narrow
      ? { left: 0, right: 0, top: 0, bottom: opts.bottom ?? (opts.right ? Math.round(window.innerHeight * 0.42) : 0) }
      : { left: opts.left ?? 0, right: opts.right ?? 0, top: 0, bottom: 0 };
    stageBackground.value = Boolean(opts.background);
    sceneRef.current?.setAttract(Boolean(opts.attract));
    sceneRef.current?.setInteractive(opts.interactive ?? true);
    return () => {
      railContent.value = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export const DOCK_WIDTH = 368;
export const LEDGER_WIDTH = () => Math.min(820, Math.round(window.innerWidth * 0.6));
