import { useEffect } from 'preact/hooks';
import { railContent, sceneRef, stageBackground, stageInsets } from '../app/store';

/**
 * Declares how a view uses the 3D stage: which edges are covered by docked UI (px),
 * whether it covers the stage (background render rate) and the showcase orbit.
 */
export function useStage(opts: { right?: number; left?: number; bottom?: number; background?: boolean; attract?: boolean; interactive?: boolean }, deps: unknown[] = []): void {
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 920px)').matches;
    // On narrow screens the header sits over the stage; keep the board below it.
    const header = narrow ? Math.round(document.querySelector('.top-chrome')?.getBoundingClientRect().bottom ?? 0) : 0;
    // The visible height: on phones innerHeight can include space behind the browser's toolbars.
    const visible = document.querySelector('.stage-root')?.clientHeight || window.visualViewport?.height || window.innerHeight;
    stageInsets.value = narrow
      ? { left: 0, right: 0, top: header, bottom: opts.bottom ?? (opts.right ? Math.round(visible * 0.42) : 0) }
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
