export type CollectionName = 'themes' | 'shaderPresets' | 'scenarios' | 'pieceLore';

export interface ThemeEntry {
  id: string;
  name: string;
  shortLabel: string;
  timeLabel: string;
  summary: string;
  /** rain / kiln: the atmospheric worlds; clean: flat squares, neutral table, even light. */
  shaderMode: 'rain' | 'kiln' | 'clean';
  tableBase: string;
  lightSquare: string;
  darkSquare: string;
  whitePiece: string;
  blackPiece: string;
  accentColor: string;
  keyLightColor: string;
  crackleIntensity: number;
  glazeRoughness: number;
}

export interface ShaderPresetEntry {
  id: string;
  name: string;
  summary: string;
  rippleAmplitude: number;
  rippleFrequency: number;
  causticIntensity: number;
  fresnelPower: number;
  emberDensity: number;
  grainStrength: number;
}

export interface ScenarioEntry {
  id: string;
  name: string;
  eco?: string;
  summary: string;
  fen: string;
  recommendedThemeId?: string;
  recommendedShaderId?: string;
  difficulty?: number;
}

export interface PieceLoreEntry {
  id: string;
  pieceType: string;
  title: string;
  ceramicForm: string;
  tacticalNote: string;
}

export interface CmsFieldSchema {
  key: string;
  type: 'slug' | 'string' | 'text' | 'color' | 'number' | 'reference';
  required?: boolean;
  min?: number;
  max?: number;
  step?: number;
  target?: CollectionName;
}

export interface CmsCollectionSchema {
  label: string;
  description: string;
  fields: CmsFieldSchema[];
}

export interface CmsSchema {
  version: string;
  cmsName: string;
  collections: Record<CollectionName, CmsCollectionSchema>;
}

export interface CmsBundle {
  schema: CmsSchema;
  themes: ThemeEntry[];
  shaderPresets: ShaderPresetEntry[];
  scenarios: ScenarioEntry[];
  pieceLore: PieceLoreEntry[];
  /** True when edits persist somewhere (local CMS server or Supabase). */
  apiConnected: boolean;
  source?: 'local' | 'supabase' | 'static';
}
