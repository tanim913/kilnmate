import defaultSchema from '../../cms-data/schema.json';
import defaultThemes from '../../cms-data/themes.json';
import defaultShaders from '../../cms-data/shaderPresets.json';
import defaultScenarios from '../../cms-data/scenarios.json';
import defaultLore from '../../cms-data/pieceLore.json';
import { supabase } from '../net/supabase';
import type {
  CmsBundle,
  CmsCollectionSchema,
  CmsSchema,
  CollectionName,
  PieceLoreEntry,
  ScenarioEntry,
  ShaderPresetEntry,
  ThemeEntry,
} from './types';

export type CollectionItemMap = {
  themes: ThemeEntry;
  shaderPresets: ShaderPresetEntry;
  scenarios: ScenarioEntry;
  pieceLore: PieceLoreEntry;
};

const COLLECTIONS: CollectionName[] = ['themes', 'shaderPresets', 'scenarios', 'pieceLore'];

/** The local REST server only exists under `vite` / `vite preview`. */
const LOCAL_API = import.meta.env.DEV || ['localhost', '127.0.0.1'].includes(location.hostname);

function bundledDefaults(): CmsBundle {
  return {
    schema: defaultSchema as CmsSchema,
    themes: defaultThemes as ThemeEntry[],
    shaderPresets: defaultShaders as ShaderPresetEntry[],
    scenarios: defaultScenarios as ScenarioEntry[],
    pieceLore: defaultLore as PieceLoreEntry[],
    apiConnected: false,
    source: 'static',
  };
}

/** Same rules as server/cms.mjs, so hosted writes are checked before they reach the database. */
function validate(schema: CmsCollectionSchema | undefined, item: unknown): string | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return 'Payload must be a JSON object.';
  const rec = item as Record<string, unknown>;
  for (const field of schema?.fields ?? []) {
    const val = rec[field.key];
    if (field.required && (val === undefined || val === null || val === '')) return `Missing required field "${field.key}".`;
    if (val !== undefined && field.type === 'number') {
      if (typeof val !== 'number' || Number.isNaN(val)) return `Field "${field.key}" must be a number.`;
      if (field.min !== undefined && val < field.min) return `Field "${field.key}" must be >= ${field.min}.`;
      if (field.max !== undefined && val > field.max) return `Field "${field.key}" must be <= ${field.max}.`;
    }
    if (val !== undefined && field.type === 'color' && typeof val === 'string' && !/^#[0-9a-fA-F]{6}$/.test(val)) {
      return `Field "${field.key}" must be a 6-digit hex color.`;
    }
  }
  return null;
}

/**
 * Headless CMS client with three tiers:
 *  - local: the `/api/cms/*` REST server bundled with the Vite dev/preview server (writes JSON files)
 *  - supabase: `cms_entries` rows override the bundled entries; only admins can write (RLS)
 *  - static: the bundled collection JSON, read-only
 */
export class KilnCmsClient {
  private readonly baseUrl = '/api/cms';
  private source: CmsBundle['source'] = 'static';
  private bundle: CmsBundle | null = null;

  async loadBundle(): Promise<CmsBundle> {
    if (LOCAL_API) {
      try {
        const res = await fetch(`${this.baseUrl}/export`, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { schema: CmsSchema; collections: Record<CollectionName, unknown[]> };
        this.source = 'local';
        return (this.bundle = {
          schema: data.schema,
          themes: data.collections.themes as ThemeEntry[],
          shaderPresets: data.collections.shaderPresets as ShaderPresetEntry[],
          scenarios: data.collections.scenarios as ScenarioEntry[],
          pieceLore: data.collections.pieceLore as PieceLoreEntry[],
          apiConnected: true,
          source: 'local',
        });
      } catch {
        /* fall through to the bundled copy */
      }
    }
    this.source = supabase ? 'supabase' : 'static';
    return (this.bundle = { ...bundledDefaults(), source: this.source, apiConnected: Boolean(supabase) });
  }

  /**
   * Hosted builds paint with the bundled collections, then merge `cms_entries` overrides in the
   * background so the first frame never waits on the network. Returns null when nothing changed.
   */
  async loadRemoteOverrides(): Promise<CmsBundle | null> {
    if (this.source !== 'supabase' || !supabase || !this.bundle) return null;
    const { data, error } = await supabase
      .from('cms_entries')
      .select('collection, id, data, position')
      .in('collection', COLLECTIONS)
      .order('position');
    if (error || !data?.length) return null;
    const next: CmsBundle = { ...this.bundle };
    for (const name of COLLECTIONS) {
      const rows = data.filter((r) => r.collection === name);
      if (!rows.length) continue;
      const merged = new Map<string, unknown>((next[name] as Array<{ id: string }>).map((e) => [e.id, e]));
      for (const r of rows) merged.set(r.id as string, { ...(r.data as object), id: r.id });
      (next as unknown as Record<string, unknown>)[name] = [...merged.values()];
    }
    this.bundle = next;
    return next;
  }

  private find<K extends CollectionName>(collection: K, id: string): CollectionItemMap[K] | undefined {
    return (this.bundle?.[collection] as Array<CollectionItemMap[K]> | undefined)?.find((e) => e.id === id);
  }

  private async remoteUpsert<K extends CollectionName>(collection: K, entry: CollectionItemMap[K]): Promise<CollectionItemMap[K]> {
    if (!supabase) throw new Error('This build has no CMS backend; edits apply to this session only.');
    const err = validate(this.bundle?.schema.collections[collection], entry);
    if (err) throw new Error(err);
    const { data: auth } = await supabase.auth.getSession();
    if (!auth.session) throw new Error('Sign in with an admin account to publish to the CMS.');
    const position = (this.bundle?.[collection] as unknown[] | undefined)?.length ?? 0;
    const { error } = await supabase
      .from('cms_entries')
      .upsert({ collection, id: entry.id, data: entry, position, updated_at: new Date().toISOString() });
    if (error) {
      throw new Error(/row-level security/i.test(error.message) ? 'Only admins can publish to the shared CMS.' : error.message);
    }
    if (this.bundle) {
      const list = (this.bundle[collection] as Array<CollectionItemMap[K]>).filter((e) => e.id !== entry.id);
      this.bundle = { ...this.bundle, [collection]: [...list, entry] };
    }
    return entry;
  }

  async createEntry<K extends CollectionName>(collection: K, entry: CollectionItemMap[K]): Promise<CollectionItemMap[K]> {
    if (this.source !== 'local') return this.remoteUpsert(collection, entry);
    const res = await fetch(`${this.baseUrl}/collections/${collection}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Failed to create ${collection} entry`);
    return data as CollectionItemMap[K];
  }

  async updateEntry<K extends CollectionName>(collection: K, id: string, patch: Partial<CollectionItemMap[K]>): Promise<CollectionItemMap[K]> {
    if (this.source !== 'local') {
      const current = this.find(collection, id);
      if (!current) throw new Error(`Unknown ${collection} entry "${id}".`);
      return this.remoteUpsert(collection, { ...current, ...patch, id } as CollectionItemMap[K]);
    }
    const res = await fetch(`${this.baseUrl}/collections/${collection}/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Failed to update ${collection}/${id}`);
    return data as CollectionItemMap[K];
  }

  async deleteEntry(collection: CollectionName, id: string): Promise<void> {
    if (this.source !== 'local') {
      if (!supabase) throw new Error('This build has no CMS backend.');
      const { error } = await supabase.from('cms_entries').delete().eq('collection', collection).eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    const res = await fetch(`${this.baseUrl}/collections/${collection}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Failed to delete ${collection}/${id}`);
  }
}

/** One client for the whole app, so the studio writes against the bundle that was loaded. */
export const cmsClient = new KilnCmsClient();
