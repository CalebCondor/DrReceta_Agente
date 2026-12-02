/*──────────────────────────────────────────────────────────────────────────
  ENDPOINTS DE LA API DE CUSTODIA (configurables vía env)

  La base se resuelve desde `process.env.CUSTODIA_API_URL` (default
  `http://localhost:3000`). Cada endpoint bajo `/api/ia/*` responde una de
  las preguntas principales del asistente virtual Carlos.
  ─────────────────────────────────────────────────────────────────────────*/

const CUSTODIA_API_URL: string = (
  process.env.CUSTODIA_API_URL?.trim() || 'http://localhost:3000'
).replace(/\/$/, '');

export const CUSTODIA_PENDIENTES_URL = `${CUSTODIA_API_URL}/api/ia/pendientes`;
export const CUSTODIA_POR_VENCER_URL = `${CUSTODIA_API_URL}/api/ia/por-vencer`;
export const CUSTODIA_CREDENCIALES_URL = `${CUSTODIA_API_URL}/api/ia/credenciales`;
export const CUSTODIA_DOCTORES_URL = `${CUSTODIA_API_URL}/api/ia/doctores`;
export const CUSTODIA_RESUMEN_URL = `${CUSTODIA_API_URL}/api/ia/resumen`;
