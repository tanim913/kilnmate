import { Alignment, EventType, Fit, Layout, Rive, RuntimeLoader, type StateMachineInput } from '@rive-app/canvas';

let wasmConfigured = false;

export interface RiveControllerOptions {
  canvas: HTMLCanvasElement;
  onInteractiveToggle?: (isOn: boolean) => void;
  onStatus?: (label: string) => void;
}

/**
 * Loads the self-hosted Rive WASM runtime and `switch_event_example.riv`
 * State Machine (`Main State Machine`), keeping state synced with the
 * interactive match mode switch in the HUD.
 */
export class RiveModeWidget {
  private rive: Rive | null = null;
  private inputs: StateMachineInput[] = [];
  private disposed = false;

  constructor(private readonly opts: RiveControllerOptions) {
    if (!wasmConfigured) {
      RuntimeLoader.setWasmUrl('/rive/rive.wasm');
      wasmConfigured = true;
    }
    this.init();
  }

  private init(): void {
    try {
      this.rive = new Rive({
        src: '/rive/switch_event_example.riv',
        canvas: this.opts.canvas,
        autoplay: true,
        stateMachines: 'Main State Machine',
        layout: new Layout({
          fit: Fit.Contain,
          alignment: Alignment.Center,
        }),
        onLoad: () => {
          if (this.disposed || !this.rive) return;
          const wrap = this.opts.canvas.parentElement;
          if (wrap) wrap.setAttribute('data-ready', 'true');
          this.rive.resizeDrawingSurfaceToCanvas();
          this.rive.play();
          this.inputs = this.rive.stateMachineInputs('Main State Machine') ?? [];
          this.opts.onStatus?.('Rive State Machine Active');
        },
        onLoadError: () => {
          this.opts.onStatus?.('Rive fallback');
        },
      });

      this.rive.on(EventType.RiveEvent, (event) => {
        const data = event.data as { name?: string } | undefined;
        if (!data?.name) return;
        const nameLower = data.name.toLowerCase();
        if (nameLower.includes('on')) {
          this.opts.onInteractiveToggle?.(true);
        } else if (nameLower.includes('off')) {
          this.opts.onInteractiveToggle?.(false);
        }
      });
    } catch {
      this.opts.onStatus?.('Rive unavailable');
    }
  }

  syncBoolean(active: boolean): void {
    for (const input of this.inputs) {
      if (typeof input.value === 'boolean') {
        input.value = active;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.rive?.cleanup();
    this.rive = null;
  }
}
