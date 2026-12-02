// src/agent/tools/executor.ts
// Ejecuta la herramienta de Custodia solicitada por el modelo y devuelve JSON string.

import { apiGet } from '../../api/http';
import {
  CUSTODIA_CREDENCIALES_URL,
  CUSTODIA_DOCTORES_URL,
  CUSTODIA_PENDIENTES_URL,
  CUSTODIA_POR_VENCER_URL,
  CUSTODIA_RESUMEN_URL,
} from '../../api/urls';
import { DbService } from '../db/db.service';

function toQueryString(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return String(raw);
  }
  if (typeof raw === 'boolean') {
    return raw ? 'true' : 'false';
  }
  return null;
}

export async function executeTool(
  toolName: string,
  toolInput: Record<string, unknown>,
  _chatId: number,
  _db?: DbService,
): Promise<string> {
  if (toolName === 'consultar_documentos_pendientes') {
    const params: Record<string, string> = {};
    const doctor = toQueryString(toolInput['doctor']);
    const documento = toQueryString(toolInput['documento']);
    if (doctor) params['doctor'] = doctor;
    if (documento) params['documento'] = documento;
    if (toolInput['soloCriticos'] === true || toolInput['soloCriticos'] === 'true') {
      params['soloCriticos'] = 'true';
    }
    return JSON.stringify(await apiGet(CUSTODIA_PENDIENTES_URL, params));
  }

  if (toolName === 'consultar_documentos_por_vencer') {
    const params: Record<string, string> = {};
    const maxDays = toQueryString(toolInput['maxDays']);
    const bucket = toQueryString(toolInput['bucket']);
    const doctor = toQueryString(toolInput['doctor']);
    const documento = toQueryString(toolInput['documento']);
    if (maxDays) params['maxDays'] = maxDays;
    if (bucket) params['bucket'] = bucket;
    if (doctor) params['doctor'] = doctor;
    if (documento) params['documento'] = documento;
    return JSON.stringify(await apiGet(CUSTODIA_POR_VENCER_URL, params));
  }

  if (toolName === 'consultar_catalogo_credenciales') {
    const params: Record<string, string> = {};
    const categoria = toQueryString(toolInput['categoria']);
    const buscar = toQueryString(toolInput['buscar']);
    const importancia = toQueryString(toolInput['importancia']);
    if (categoria) params['categoria'] = categoria;
    if (buscar) params['buscar'] = buscar;
    if (importancia) params['importancia'] = importancia;
    return JSON.stringify(await apiGet(CUSTODIA_CREDENCIALES_URL, params));
  }

  if (toolName === 'consultar_doctores_documentos') {
    const params: Record<string, string> = {};
    const doctor = toQueryString(toolInput['doctor']);
    const especialidad = toQueryString(toolInput['especialidad']);
    const estado = toQueryString(toolInput['estado']);
    if (doctor) params['doctor'] = doctor;
    if (especialidad) params['especialidad'] = especialidad;
    if (estado) params['estado'] = estado;
    return JSON.stringify(await apiGet(CUSTODIA_DOCTORES_URL, params));
  }

  if (toolName === 'consultar_resumen_custodia') {
    return JSON.stringify(await apiGet(CUSTODIA_RESUMEN_URL));
  }

  return JSON.stringify({
    success: false,
    error: `Herramienta desconocida: ${toolName}`,
  });
}
