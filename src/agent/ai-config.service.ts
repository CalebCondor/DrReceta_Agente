import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { DbService } from './db.service';

export interface AnthropicModelOption {
  id: string;
  name: string;
  description?: string;
  createdAt?: string;
}

export interface PublicAiConfig {
  provider: 'anthropic';
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  apiKeySource: 'database' | 'env' | 'none';
  model: string;
  modelSource: 'database' | 'env' | 'default';
  updatedAt: string | null;
  availableModels: AnthropicModelOption[];
}

export interface UpdateAiConfigInput {
  anthropicApiKey?: string;
  anthropicModel?: string;
  clearApiKey?: boolean;
}

interface StoredConfigRow {
  provider: string;
  anthropic_api_key: string | null;
  anthropic_model: string | null;
  updated_at: Date | string | null;
}

const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-4-5-20250929';

export const FALLBACK_ANTHROPIC_MODELS: AnthropicModelOption[] = [
  {
    id: 'claude-sonnet-4-5-20250929',
    name: 'Claude Sonnet 4.5',
    description: 'Equilibrio óptimo entre velocidad, calidad y costo (Recomendado)',
  },
  {
    id: 'claude-opus-4-1-20250805',
    name: 'Claude Opus 4.1',
    description: 'Máxima capacidad de razonamiento para tareas complejas',
  },
  {
    id: 'claude-sonnet-4-20250514',
    name: 'Claude Sonnet 4',
    description: 'Alto rendimiento general y respuestas rápidas',
  },
  {
    id: 'claude-opus-4-20250514',
    name: 'Claude Opus 4',
    description: 'Modelo avanzado para análisis profundo',
  },
  {
    id: 'claude-haiku-4-5-20251001',
    name: 'Claude Haiku 4.5',
    description: 'Ultrarrápido y económico para respuestas ágiles',
  },
  {
    id: 'claude-3-7-sonnet-20250219',
    name: 'Claude 3.7 Sonnet',
    description: 'Generación anterior de Sonnet',
  },
  {
    id: 'claude-3-5-haiku-20241022',
    name: 'Claude 3.5 Haiku',
    description: 'Modelo ligero y rápido de generación anterior',
  },
];

function maskApiKey(key: string | null | undefined): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 12) {
    return `${trimmed.slice(0, 3)}••••${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 10)}••••••••${trimmed.slice(-4)}`;
}

@Injectable()
export class AiConfigService {
  private readonly logger = new Logger(AiConfigService.name);

  private loaded = false;
  private tableEnsured = false;
  private dbApiKey: string | null = null;
  private dbModel: string | null = null;
  private updatedAt: string | null = null;

  private cachedClient: Anthropic | null = null;
  private cachedClientKey: string | null = null;

  constructor(private readonly db: DbService) {}

  private async ensureTable(): Promise<void> {
    if (this.tableEnsured) return;
    await this.db.query(`
      CREATE TABLE IF NOT EXISTS configuracion_ia (
        id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        provider TEXT NOT NULL DEFAULT 'anthropic',
        anthropic_api_key TEXT,
        anthropic_model TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    this.tableEnsured = true;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      await this.ensureTable();
      const { rows } = await this.db.query(
        'SELECT provider, anthropic_api_key, anthropic_model, updated_at FROM configuracion_ia WHERE id = 1',
      );
      const row = (rows as StoredConfigRow[])[0];
      if (row) {
        this.dbApiKey = row.anthropic_api_key?.trim() || null;
        this.dbModel = row.anthropic_model?.trim() || null;
        this.updatedAt = row.updated_at
          ? new Date(row.updated_at).toISOString()
          : null;
      }
      this.loaded = true;
    } catch (e) {
      this.logger.warn(`No se pudo cargar configuracion_ia desde BD: ${e}`);
    }
  }

  private resolveApiKey(): { key: string; source: 'database' | 'env' | 'none' } {
    if (this.dbApiKey) {
      return { key: this.dbApiKey, source: 'database' };
    }
    const envKey = process.env.ANTHROPIC_API_KEY?.trim() || '';
    if (envKey) {
      return { key: envKey, source: 'env' };
    }
    return { key: '', source: 'none' };
  }

  private resolveModel(): {
    model: string;
    source: 'database' | 'env' | 'default';
  } {
    if (this.dbModel) {
      return { model: this.dbModel, source: 'database' };
    }
    const envModel = process.env.ANTHROPIC_MODEL?.trim() || '';
    if (envModel) {
      return { model: envModel, source: 'env' };
    }
    return { model: DEFAULT_ANTHROPIC_MODEL, source: 'default' };
  }

  /** Devuelve el modelo activo actualmente (sincrónico, usa caché o .env) */
  getCurrentModelSync(): string {
    return this.resolveModel().model;
  }

  /** Devuelve el modelo activo asegurando que se cargó la configuración de BD */
  async getModel(): Promise<string> {
    await this.ensureLoaded();
    return this.resolveModel().model;
  }

  /** Devuelve el cliente Anthropic listo para usar con el token activo */
  async getClient(): Promise<Anthropic> {
    await this.ensureLoaded();
    const { key } = this.resolveApiKey();
    if (!key) {
      throw new Error(
        'No hay un token de Anthropic configurado. Configúralo en el panel o en ANTHROPIC_API_KEY.',
      );
    }
    if (!this.cachedClient || this.cachedClientKey !== key) {
      this.cachedClient = new Anthropic({ apiKey: key });
      this.cachedClientKey = key;
    }
    return this.cachedClient;
  }

  /** Lista modelos disponibles desde Anthropic API (sin consumir tokens), con fallback local */
  async fetchAvailableModels(
    apiKeyOverride?: string,
  ): Promise<{ models: AnthropicModelOption[]; fromApi: boolean; error?: string }> {
    await this.ensureLoaded();
    const key = apiKeyOverride?.trim() || this.resolveApiKey().key;
    if (!key) {
      return {
        models: FALLBACK_ANTHROPIC_MODELS,
        fromApi: false,
        error: 'No hay token configurado',
      };
    }

    try {
      const testClient = new Anthropic({ apiKey: key });
      const page = await testClient.models.list({ limit: 100 });
      const apiModels: AnthropicModelOption[] = (page.data ?? []).map((m) => {
        const fallback = FALLBACK_ANTHROPIC_MODELS.find((f) => f.id === m.id);
        return {
          id: m.id,
          name: m.display_name || fallback?.name || m.id,
          description: fallback?.description,
          createdAt: m.created_at,
        };
      });

      if (apiModels.length > 0) {
        return { models: apiModels, fromApi: true };
      }
      return { models: FALLBACK_ANTHROPIC_MODELS, fromApi: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`Error consultando modelos en Anthropic: ${msg}`);
      return {
        models: FALLBACK_ANTHROPIC_MODELS,
        fromApi: false,
        error: msg,
      };
    }
  }

  /** Devuelve la configuración pública (sin exponer el token completo) */
  async getPublicConfig(includeLiveModels = false): Promise<PublicAiConfig> {
    await this.ensureLoaded();
    const { key, source: apiKeySource } = this.resolveApiKey();
    const { model, source: modelSource } = this.resolveModel();

    let availableModels = FALLBACK_ANTHROPIC_MODELS;
    if (includeLiveModels && key) {
      const res = await this.fetchAvailableModels();
      if (res.models.length > 0) {
        availableModels = res.models;
      }
    }

    // Asegurar que el modelo activo siempre aparezca en la lista
    if (model && !availableModels.some((m) => m.id === model)) {
      availableModels = [
        { id: model, name: model, description: 'Modelo configurado actualmente' },
        ...availableModels,
      ];
    }

    return {
      provider: 'anthropic',
      hasApiKey: key.length > 0,
      apiKeyMasked: maskApiKey(key),
      apiKeySource,
      model,
      modelSource,
      updatedAt: this.updatedAt,
      availableModels,
    };
  }

  /** Actualiza token y/o modelo de Anthropic en PostgreSQL y recarga el cliente en vivo */
  async updateConfig(input: UpdateAiConfigInput): Promise<PublicAiConfig> {
    await this.ensureLoaded();
    await this.ensureTable();

    let nextApiKey = this.dbApiKey;
    if (input.clearApiKey) {
      nextApiKey = null;
    } else if (
      typeof input.anthropicApiKey === 'string' &&
      input.anthropicApiKey.trim().length > 0
    ) {
      nextApiKey = input.anthropicApiKey.trim();
    }

    let nextModel = this.dbModel;
    if (
      typeof input.anthropicModel === 'string' &&
      input.anthropicModel.trim().length > 0
    ) {
      nextModel = input.anthropicModel.trim();
    }

    const { rows } = await this.db.query(
      `INSERT INTO configuracion_ia (id, provider, anthropic_api_key, anthropic_model, updated_at)
       VALUES (1, 'anthropic', $1, $2, CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE SET
         provider = 'anthropic',
         anthropic_api_key = EXCLUDED.anthropic_api_key,
         anthropic_model = EXCLUDED.anthropic_model,
         updated_at = CURRENT_TIMESTAMP
       RETURNING updated_at`,
      [nextApiKey, nextModel],
    );

    const updatedRow = (rows as { updated_at?: Date | string }[])[0];
    this.dbApiKey = nextApiKey;
    this.dbModel = nextModel;
    this.updatedAt = updatedRow?.updated_at
      ? new Date(updatedRow.updated_at).toISOString()
      : new Date().toISOString();
    this.loaded = true;

    // Invalidar cliente en caché para que use el nuevo token de inmediato
    this.cachedClient = null;
    this.cachedClientKey = null;

    this.logger.log(
      `Configuración IA actualizada: modelo=${this.resolveModel().model}, tokenSource=${this.resolveApiKey().source}`,
    );

    return this.getPublicConfig(true);
  }

  /** Prueba la validez de un token llamando a Anthropic models.list() */
  async testConnection(apiKeyOverride?: string): Promise<{
    valid: boolean;
    models: AnthropicModelOption[];
    error?: string;
  }> {
    await this.ensureLoaded();
    const keyToTest = apiKeyOverride?.trim() || this.resolveApiKey().key;
    if (!keyToTest) {
      return {
        valid: false,
        models: FALLBACK_ANTHROPIC_MODELS,
        error: 'Ingresa un token de Anthropic o guarda uno primero.',
      };
    }

    const result = await this.fetchAvailableModels(keyToTest);
    if (result.fromApi) {
      return {
        valid: true,
        models: result.models,
      };
    }

    return {
      valid: false,
      models: FALLBACK_ANTHROPIC_MODELS,
      error: result.error || 'Token inválido o sin conexión con Anthropic.',
    };
  }
}
