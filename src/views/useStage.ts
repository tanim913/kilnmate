import { useEffect } from 'preact/hooks';
import { railContent, sceneRef, stageBackground, stageInsets } from '../app/store';

const NARROW = '(max-width: 920px)';

/** Top edge in page pixels, ignoring transforms (the sheet slides in with a translate). */
function layoutTop(el: HTMLElement): number {
  let y = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) y += e.offsetTop;
  return y;
}

/**
 * Phones: the board fills what is left between the header (and the top player card) and the
 * bottom sheet (and the bottom player card). Measured from the DOM, so it follows the sheet's
 * real height and whatever the view is showing (setup panel or a game with player cards).
 */
function measureNarrow(fixedBottom: number | undefined, hasPanel: boolean): { top: number; bottom: number } {
  const visible = document.querySelector<HTMLElement>('.stage-root')?.clientHeight || window.visualViewport?.height || window.innerHeight;
  const header = document.querySelector<HTMLElement>('.top-chrome');
  let top = header ? layoutTop(header) + header.offsetHeight : 0;
  const topCard = document.querySelector<HTMLElement>('.player-card.is-top');
  if (topCard) top = Math.max(top, layoutTop(topCard) + topCard.offsetHeight + 4);

  if (fixedBottom !== undefined) return { top: Math.round(top), bottom: fixedBottom };
  if (!hasPanel) return { top: Math.round(top), bottom: 0 };
  let floor = visible;
  const dock = document.querySelector<HTMLElement>('.dock:not(.is-full)');
  if (dock) floor = Math.min(floor, layoutTop(dock));
  const bottomCard = document.querySelector<HTMLElement>('.player-card.is-bottom');
  if (bottomCard) floor = Math.min(floor, layoutTop(bottomCard) - 4);
  if (!dock && !bottomCard) floor = visible * 0.58;
  return { top: Math.round(top), bottom: Math.max(0, Math.round(visible - floor)) };
}

/**
 * Declares how a view uses the 3D stage: which edges are covered by docked UI (px),
 * whether it covers the stage (background render rate) and the showcase orbit.
 */
export function useStage(opts: { right?: number; left?: number; bottom?: number; background?: boolean; attract?: boolean; interactive?: boolean }, deps: unknown[] = []): void {
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    let frame = 0;
    const apply = (force = false) => {
      frame = 0;
      const next = mq.matches
        ? { left: 0, right: 0, ...measureNarrow(opts.bottom, Boolean(opts.right)) }
        : { left: opts.left ?? 0, right: opts.right ?? 0, top: 0, bottom: 0 };
      const cur = stageInsets.value;
      // Re-posing the camera on every DOM change would undo the player's own orbit: only on real change.
      if (force || Math.abs(cur.top - next.top) > 2 || Math.abs(cur.bottom - next.bottom) > 2 || cur.left !== next.left || cur.right !== next.right) {
        stageInsets.value = next;
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => apply());
    };
    apply(true);
    stageBackground.value = Boolean(opts.background);
    sceneRef.current?.setAttract(Boolean(opts.attract));
    sceneRef.current?.setInteractive(opts.interactive ?? true);

    // Phones: panels appear after the first render (setup → game, player cards) and the
    // browser's toolbars change the visible height.
    const root = document.querySelector('.stage-root');
    const observer = new MutationObserver(() => {
      if (mq.matches) schedule();
    });
    if (root) observer.observe(root, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    mq.addEventListener('change', schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      mq.removeEventListener('change', schedule);
      if (frame) cancelAnimationFrame(frame);
      railContent.value = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export const DOCK_WIDTH = 368;
export const LEDGER_WIDTH = () => Math.min(820, Math.round(window.innerWidth * 0.6));
