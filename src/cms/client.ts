import defaultSchema from '../../cms-data/schema.json';
import defaultThemes from '../../cms-data/themes.json';
import defaultShaders from '../../cms-data/shaderPresets.json';
import defaultScenarios from '../../cms-data/scenarios.json';
import defaultLore from '../../cms-data/pieceLore.json';
import type {
  CmsBundle,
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

/**
 * Headless CMS client targeting `/api/cms/*` with clean fallback to bundled
 * collection JSON when running in a serverless/static environment.
 */
export class KilnCmsClient {
  private readonly baseUrl = '/api/cms';

  async loadBundle(): Promise<CmsBundle> {
    try {
      const res = await fetch(`${this.baseUrl}/export`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        schema: CmsSchema;
        collections: {
          themes: ThemeEntry[];
          shaderPresets: ShaderPresetEntry[];
          scenarios: ScenarioEntry[];
          pieceLore: PieceLoreEntry[];
        };
      };
      return {
        schema: data.schema,
        themes: data.collections.themes,
        shaderPresets: data.collections.shaderPresets,
        scenarios: data.collections.scenarios,
        pieceLore: data.collections.pieceLore,
        apiConnected: true,
      };
    } catch {
      return {
        schema: defaultSchema as CmsSchema,
        themes: defaultThemes as ThemeEntry[],
        shaderPresets: defaultShaders as ShaderPresetEntry[],
        scenarios: defaultScenarios as ScenarioEntry[],
        pieceLore: defaultLore as PieceLoreEntry[],
        apiConnected: false,
      };
    }
  }

  async createEntry<K extends CollectionName>(
    collection: K,
    entry: CollectionItemMap[K],
  ): Promise<CollectionItemMap[K]> {
    const res = await fetch(`${this.baseUrl}/collections/${collection}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Failed to create ${collection} entry`);
    }
    return data as CollectionItemMap[K];
  }

  async updateEntry<K extends CollectionName>(
    collection: K,
    id: string,
    patch: Partial<CollectionItemMap[K]>,
  ): Promise<CollectionItemMap[K]> {
    const res = await fetch(`${this.baseUrl}/collections/${collection}/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Failed to update ${collection}/${id}`);
    }
    return data as CollectionItemMap[K];
  }

  async deleteEntry(collection: CollectionName, id: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/collections/${collection}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Failed to delete ${collection}/${id}`);
    }
  }
}
