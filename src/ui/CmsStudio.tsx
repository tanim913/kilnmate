import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { X } from 'lucide';
import { Icon } from './Icon';
import { CmsStudioDrawer } from './CmsDrawer';
import { KilnCmsClient } from '../cms/client';
import { bundle, cmsOpen, effectiveTheme, activeShader, sceneRef, themeOverride } from '../app/store';
import { updateSettings } from '../app/settings';
import { navigate } from '../app/router';
import { game } from '../game/GameController';

const client = new KilnCmsClient();

/** Preact shell around the imperative CMS Studio drawer (themes, shaders, scenarios, lore). */
export function CmsStudio(): JSX.Element {
  const bodyRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<CmsStudioDrawer | null>(null);

  useEffect(() => {
    const b = bundle.value;
    if (!b || !bodyRef.current || !statusRef.current || !tabsRef.current) return;
    const tabs = tabsRef.current.querySelectorAll<HTMLButtonElement>('button[data-tab]');
    drawerRef.current = new CmsStudioDrawer(bodyRef.current, statusRef.current, tabs, client, b, effectiveTheme.value?.id ?? '', activeShader.value?.id ?? '', '', {
      onSelectTheme: (t) => {
        themeOverride.value = null;
        updateSettings({ themeId: t.id });
      },
      onSelectShader: (p) => updateSettings({ shaderId: p.id }),
      onLiveShaderUniforms: (p) => sceneRef.current?.applyShaderPreset(p),
      onLoadScenario: (sc) => {
        if (sc.recommendedThemeId) updateSettings({ themeId: sc.recommendedThemeId });
        if (sc.recommendedShaderId) updateSettings({ shaderId: sc.recommendedShaderId });
        cmsOpen.value = false;
        navigate(`/analysis?fen=${encodeURIComponent(sc.fen)}`);
      },
      onSaveCurrentAsScenario: async (name, summary) => {
        const slug = name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '');
        const created = await client.createEntry('scenarios', {
          id: `${slug || 'scenario'}-${Date.now().toString().slice(-4)}`,
          name,
          eco: 'CMS',
          summary,
          fen: game.snapshot.value.fen,
          recommendedThemeId: effectiveTheme.value?.id,
          recommendedShaderId: activeShader.value?.id,
        });
        const next = { ...bundle.value!, scenarios: [...bundle.value!.scenarios, created] };
        bundle.value = next;
        drawerRef.current?.updateState(next, effectiveTheme.value?.id ?? '', activeShader.value?.id ?? '', created.id);
      },
      onBundleChanged: (next) => {
        bundle.value = { ...next };
      },
    });
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (cmsOpen.value = false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const b = bundle.value;
    if (b) drawerRef.current?.updateState(b, effectiveTheme.value?.id ?? '', activeShader.value?.id ?? '', '');
  }, [effectiveTheme.value?.id, activeShader.value?.id]);

  return (
    <aside class="cms-drawer" aria-label="CMS Studio">
      <div class="cms-drawer-header">
        <div>
          <h2 class="cms-drawer-title">CMS Studio</h2>
          <p class="cms-api-status" ref={statusRef}>
            Connecting…
          </p>
        </div>
        <button type="button" class="util-btn icon-btn" aria-label="Close CMS Studio" onClick={() => (cmsOpen.value = false)}>
          <Icon node={X} />
        </button>
      </div>
      <div class="cms-tabs" role="tablist" aria-label="Collections" ref={tabsRef}>
        <button type="button" class="cms-tab is-active" role="tab" aria-selected="true" data-tab="themes">
          Themes
        </button>
        <button type="button" class="cms-tab" role="tab" aria-selected="false" data-tab="shaderPresets">
          GLSL shaders
        </button>
        <button type="button" class="cms-tab" role="tab" aria-selected="false" data-tab="scenarios">
          Scenarios
        </button>
        <button type="button" class="cms-tab" role="tab" aria-selected="false" data-tab="pieceLore">
          Lore &amp; API
        </button>
      </div>
      <div class="cms-drawer-body" ref={bodyRef} />
    </aside>
  );
}
