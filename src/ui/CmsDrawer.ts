import type {
  CmsBundle,
  CollectionName,
  ScenarioEntry,
  ShaderPresetEntry,
  ThemeEntry,
} from '../cms/types';
import type { KilnCmsClient } from '../cms/client';

export interface CmsDrawerCallbacks {
  onSelectTheme: (theme: ThemeEntry) => void;
  onSelectShader: (preset: ShaderPresetEntry) => void;
  onLiveShaderUniforms: (preset: ShaderPresetEntry) => void;
  onLoadScenario: (scenario: ScenarioEntry) => void;
  onSaveCurrentAsScenario: (name: string, summary: string) => Promise<void>;
  onBundleChanged: (bundle: CmsBundle) => void;
}

export class CmsStudioDrawer {
  private activeTab: CollectionName = 'themes';
  private feedbackMessage = '';
  private draftShader: ShaderPresetEntry | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly statusEl: HTMLElement,
    private readonly tabButtons: NodeListOf<HTMLButtonElement>,
    private readonly client: KilnCmsClient,
    private bundle: CmsBundle,
    private activeThemeId: string,
    private activeShaderId: string,
    private activeScenarioId: string,
    private readonly callbacks: CmsDrawerCallbacks,
  ) {
    this.tabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as CollectionName | undefined;
        if (!tab) return;
        this.activeTab = tab;
        this.feedbackMessage = '';
        this.syncTabs();
        this.render();
      });
    });
    this.syncStatus();
    this.render();
  }

  updateState(
    bundle: CmsBundle,
    activeThemeId: string,
    activeShaderId: string,
    activeScenarioId: string,
  ): void {
    this.bundle = bundle;
    this.activeThemeId = activeThemeId;
    this.activeShaderId = activeShaderId;
    this.activeScenarioId = activeScenarioId;
    this.syncStatus();
    this.render();
  }

  private syncStatus(): void {
    const v = this.bundle.schema.version;
    this.statusEl.textContent =
      this.bundle.source === 'local'
        ? `Local CMS · /api/cms v${v}`
        : this.bundle.source === 'supabase'
          ? `Shared CMS v${v} · admins publish, everyone else previews`
          : `Bundled CMS v${v} · edits last for this session`;
  }

  private syncTabs(): void {
    this.tabButtons.forEach((btn) => {
      const isMatch = btn.dataset.tab === this.activeTab;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });
  }

  private render(): void {
    this.root.innerHTML = '';

    if (this.activeTab === 'themes') {
      this.renderThemesTab();
    } else if (this.activeTab === 'shaderPresets') {
      this.renderShadersTab();
    } else if (this.activeTab === 'scenarios') {
      this.renderScenariosTab();
    } else {
      this.renderLoreAndSchemaTab();
    }

    if (this.feedbackMessage) {
      const msg = document.createElement('p');
      msg.className = 'cms-feedback';
      msg.textContent = this.feedbackMessage;
      this.root.appendChild(msg);
    }
  }

  private renderThemesTab(): void {
    const heading = document.createElement('h3');
    heading.className = 'cms-group-heading';
    heading.textContent = this.bundle.schema.collections.themes.label;
    this.root.appendChild(heading);

    const list = document.createElement('div');
    list.className = 'cms-item-list';

    for (const theme of this.bundle.themes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cms-item-btn${theme.id === this.activeThemeId ? ' is-active' : ''}`;
      btn.innerHTML = `
        <div class="cms-item-row">
          <span class="cms-item-title">${this.escape(theme.name)}</span>
          <span class="cms-swatches">
            <span class="cms-swatch" style="background:${this.color(theme.tableBase)}"></span>
            <span class="cms-swatch" style="background:${this.color(theme.lightSquare)}"></span>
            <span class="cms-swatch" style="background:${this.color(theme.whitePiece)}"></span>
            <span class="cms-swatch" style="background:${this.color(theme.accentColor)}"></span>
          </span>
        </div>
        <span class="cms-item-desc">${this.escape(theme.summary)}</span>
      `;
      btn.addEventListener('click', () => {
        this.activeThemeId = theme.id;
        this.callbacks.onSelectTheme(theme);
        this.render();
      });
      list.appendChild(btn);
    }
    this.root.appendChild(list);

    const activeTheme = this.bundle.themes.find((t) => t.id === this.activeThemeId);
    if (activeTheme) {
      const form = document.createElement('div');
      form.className = 'cms-editor-form';

      const formTitle = document.createElement('h3');
      formTitle.className = 'cms-group-heading';
      formTitle.textContent = `Edit Material · ${activeTheme.shortLabel}`;
      form.appendChild(formTitle);

      let crackle = activeTheme.crackleIntensity;
      let roughness = activeTheme.glazeRoughness;

      form.appendChild(
        this.createSlider('Ceramic Crackle Veining', crackle, 0, 1, 0.05, (v) => {
          crackle = v;
          this.callbacks.onSelectTheme({ ...activeTheme, crackleIntensity: crackle, glazeRoughness: roughness });
        }),
      );

      form.appendChild(
        this.createSlider('Surface Glaze Roughness', roughness, 0.05, 0.9, 0.05, (v) => {
          roughness = v;
          this.callbacks.onSelectTheme({ ...activeTheme, crackleIntensity: crackle, glazeRoughness: roughness });
        }),
      );

      const actions = document.createElement('div');
      actions.className = 'cms-action-row';
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'cms-primary-btn';
      saveBtn.textContent = 'Publish Theme to CMS';
      saveBtn.addEventListener('click', async () => {
        try {
          const updated = await this.client.updateEntry('themes', activeTheme.id, {
            crackleIntensity: crackle,
            glazeRoughness: roughness,
          });
          this.bundle.themes = this.bundle.themes.map((t) => (t.id === updated.id ? updated : t));
          this.feedbackMessage = `Published "${updated.name}"`;
          this.callbacks.onBundleChanged(this.bundle);
          this.render();
        } catch (err) {
          this.feedbackMessage = err instanceof Error ? err.message : 'Save failed';
          this.render();
        }
      });
      actions.appendChild(saveBtn);
      form.appendChild(actions);
      this.root.appendChild(form);
    }
  }

  private renderShadersTab(): void {
    const heading = document.createElement('h3');
    heading.className = 'cms-group-heading';
    heading.textContent = this.bundle.schema.collections.shaderPresets.label;
    this.root.appendChild(heading);

    const list = document.createElement('div');
    list.className = 'cms-item-list';

    for (const preset of this.bundle.shaderPresets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cms-item-btn${preset.id === this.activeShaderId ? ' is-active' : ''}`;
      btn.innerHTML = `
        <div class="cms-item-row">
          <span class="cms-item-title">${this.escape(preset.name)}</span>
          <span class="cms-item-tag">amp ${preset.rippleAmplitude.toFixed(2)}</span>
        </div>
        <span class="cms-item-desc">${this.escape(preset.summary)}</span>
      `;
      btn.addEventListener('click', () => {
        this.activeShaderId = preset.id;
        this.draftShader = { ...preset };
        this.callbacks.onSelectShader(preset);
        this.render();
      });
      list.appendChild(btn);
    }
    this.root.appendChild(list);

    const current = this.bundle.shaderPresets.find((s) => s.id === this.activeShaderId);
    if (current) {
      const draft: ShaderPresetEntry =
        this.draftShader && this.draftShader.id === current.id ? this.draftShader : { ...current };
      this.draftShader = draft;

      const form = document.createElement('div');
      form.className = 'cms-editor-form';

      const formTitle = document.createElement('h3');
      formTitle.className = 'cms-group-heading';
      formTitle.textContent = `Live GLSL Uniforms · ${draft.name}`;
      form.appendChild(formTitle);

      const bindSlider = (
        label: string,
        key: keyof Pick<
          ShaderPresetEntry,
          'rippleAmplitude' | 'rippleFrequency' | 'causticIntensity' | 'fresnelPower' | 'emberDensity'
        >,
        min: number,
        max: number,
        step: number,
      ) => {
        form.appendChild(
          this.createSlider(label, draft[key], min, max, step, (val) => {
            draft[key] = val;
            this.callbacks.onLiveShaderUniforms({ ...draft });
          }),
        );
      };

      bindSlider('Ripple Amplitude', 'rippleAmplitude', 0, 2, 0.05);
      bindSlider('Wave Frequency', 'rippleFrequency', 1, 16, 0.5);
      bindSlider('Caustic Intensity', 'causticIntensity', 0, 1.5, 0.05);
      bindSlider('Fresnel Rim Power', 'fresnelPower', 1, 6, 0.2);
      bindSlider('Atmospheric Motes', 'emberDensity', 0, 1, 0.05);

      const actions = document.createElement('div');
      actions.className = 'cms-action-row';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'cms-primary-btn';
      saveBtn.textContent = 'Save Uniforms';
      saveBtn.addEventListener('click', async () => {
        try {
          const updated = await this.client.updateEntry('shaderPresets', draft.id, draft);
          this.bundle.shaderPresets = this.bundle.shaderPresets.map((s) =>
            s.id === updated.id ? updated : s,
          );
          this.feedbackMessage = `Updated GLSL preset "${updated.name}"`;
          this.callbacks.onBundleChanged(this.bundle);
          this.render();
        } catch (err) {
          this.feedbackMessage = err instanceof Error ? err.message : 'Save failed';
          this.render();
        }
      });

      const cloneBtn = document.createElement('button');
      cloneBtn.type = 'button';
      cloneBtn.className = 'cms-secondary-btn';
      cloneBtn.textContent = 'Save as New Preset';
      cloneBtn.addEventListener('click', async () => {
        const suffix = Math.floor(100 + Math.random() * 900);
        const newPreset: ShaderPresetEntry = {
          ...draft,
          id: `${draft.id}-${suffix}`,
          name: `${draft.name} #${suffix}`,
        };
        try {
          const created = await this.client.createEntry('shaderPresets', newPreset);
          this.bundle.shaderPresets = [...this.bundle.shaderPresets, created];
          this.activeShaderId = created.id;
          this.draftShader = { ...created };
          this.feedbackMessage = `Created preset "${created.name}"`;
          this.callbacks.onBundleChanged(this.bundle);
          this.callbacks.onSelectShader(created);
          this.render();
        } catch (err) {
          this.feedbackMessage = err instanceof Error ? err.message : 'Create failed';
          this.render();
        }
      });

      actions.append(saveBtn, cloneBtn);
      form.appendChild(actions);
      this.root.appendChild(form);
    }
  }

  private renderScenariosTab(): void {
    const heading = document.createElement('h3');
    heading.className = 'cms-group-heading';
    heading.textContent = this.bundle.schema.collections.scenarios.label;
    this.root.appendChild(heading);

    const list = document.createElement('div');
    list.className = 'cms-item-list';

    for (const sc of this.bundle.scenarios) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cms-item-btn${sc.id === this.activeScenarioId ? ' is-active' : ''}`;
      btn.innerHTML = `
        <div class="cms-item-row">
          <span class="cms-item-title">${this.escape(sc.name)}</span>
          <span class="cms-item-tag">${this.escape(sc.eco || 'FEN')}</span>
        </div>
        <span class="cms-item-desc">${this.escape(sc.summary)}</span>
      `;
      btn.addEventListener('click', () => {
        this.activeScenarioId = sc.id;
        this.callbacks.onLoadScenario(sc);
        this.feedbackMessage = `Loaded "${sc.name}"`;
        this.render();
      });
      list.appendChild(btn);
    }
    this.root.appendChild(list);

    const form = document.createElement('form');
    form.className = 'cms-editor-form';
    form.innerHTML = `
      <h3 class="cms-group-heading">Snapshot Board to CMS</h3>
      <div class="cms-field-row">
        <label class="cms-field-label" for="cms-new-scenario-name">Scenario Title</label>
        <input class="cms-input" id="cms-new-scenario-name" type="text" placeholder="Midnight Tactical Study" required />
      </div>
      <div class="cms-field-row">
        <label class="cms-field-label" for="cms-new-scenario-summary">Notes</label>
        <textarea class="cms-textarea" id="cms-new-scenario-summary" rows="2" placeholder="Describe the tactical idea or setup"></textarea>
      </div>
      <div class="cms-action-row">
        <button type="submit" class="cms-primary-btn">Publish Current Position</button>
      </div>
    `;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = form.querySelector<HTMLInputElement>('#cms-new-scenario-name')!;
      const summaryInput = form.querySelector<HTMLTextAreaElement>('#cms-new-scenario-summary')!;
      const title = nameInput.value.trim();
      if (!title) return;
      try {
        await this.callbacks.onSaveCurrentAsScenario(
          title,
          summaryInput.value.trim() || 'Captured from live 3D board.',
        );
        this.feedbackMessage = `Published scenario "${title}" to CMS`;
        nameInput.value = '';
        summaryInput.value = '';
        this.render();
      } catch (err) {
        this.feedbackMessage = err instanceof Error ? err.message : 'Save failed';
        this.render();
      }
    });
    this.root.appendChild(form);
  }

  private renderLoreAndSchemaTab(): void {
    const heading = document.createElement('h3');
    heading.className = 'cms-group-heading';
    heading.textContent = this.bundle.schema.collections.pieceLore.label;
    this.root.appendChild(heading);

    const list = document.createElement('div');
    list.className = 'cms-item-list';

    for (const item of this.bundle.pieceLore) {
      const card = document.createElement('div');
      card.className = 'cms-item-btn';
      card.innerHTML = `
        <div class="cms-item-row">
          <span class="cms-item-title">${this.escape(item.pieceType)} · ${this.escape(item.title)}</span>
          <span class="cms-item-tag">${this.escape(item.id.toUpperCase())}</span>
        </div>
        <span class="cms-item-desc">${this.escape(item.ceramicForm)}</span>
        <span class="cms-item-desc">${this.escape(item.tacticalNote)}</span>
      `;
      list.appendChild(card);
    }
    this.root.appendChild(list);

    const schemaTitle = document.createElement('h3');
    schemaTitle.className = 'cms-group-heading';
    schemaTitle.textContent = 'Headless CMS Schema & Endpoints';
    this.root.appendChild(schemaTitle);

    const pre = document.createElement('pre');
    pre.className = 'cms-code-block';
    pre.textContent = [
      'GET  /api/cms/schema',
      'GET  /api/cms/export',
      'GET  /api/cms/collections/:name',
      'POST /api/cms/collections/:name',
      'PUT  /api/cms/collections/:name/:id',
      '',
      JSON.stringify(
        Object.fromEntries(
          (Object.keys(this.bundle.schema.collections) as CollectionName[]).map((k) => [
            k,
            this.bundle.schema.collections[k].fields.map((f) => `${f.key}:${f.type}`),
          ]),
        ),
        null,
        2,
      ),
    ].join('\n');
    this.root.appendChild(pre);
  }

  private createSlider(
    label: string,
    initialValue: number,
    min: number,
    max: number,
    step: number,
    onChange: (val: number) => void,
  ): HTMLElement {
    const row = document.createElement('div');
    row.className = 'cms-field-row';

    const labelEl = document.createElement('label');
    labelEl.className = 'cms-field-label';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = label;
    const valSpan = document.createElement('span');
    valSpan.className = 'cms-field-val';
    valSpan.textContent = initialValue.toFixed(2);
    labelEl.append(nameSpan, valSpan);

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'cms-range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(initialValue);

    input.addEventListener('input', () => {
      const next = Number(input.value);
      valSpan.textContent = next.toFixed(2);
      onChange(next);
    });

    row.append(labelEl, input);
    return row;
  }

  /** Swatch colours come from CMS data: only plain hex colours reach the style attribute. */
  private color(value: string): string {
    return /^#[0-9a-fA-F]{3,8}$/.test(value) ? value : 'transparent';
  }

  private escape(value: string): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
