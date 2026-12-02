// src/agent/tools/tools.ts
// Definiciones de las herramientas (tools) de Custodia que Carlos puede invocar.

import Anthropic from '@anthropic-ai/sdk';

export const TOOLS: Anthropic.Tool[] = [
  {
    name: 'consultar_documentos_pendientes',
    description:
      'Consulta a qué doctores les faltan documentos o credenciales por subir y exactamente cuáles son. ' +
      'Úsala cuando pregunten: "¿a qué doctores les faltan documentos?", "¿qué le falta al doctor X?", ' +
      '"¿a quién le falta tal credencial/licencia?", "¿qué documentos críticos faltan por subir?". ' +
      'Devuelve totales (doctores con pendientes, documentos pendientes, críticos pendientes) y el listado ' +
      'detallado por doctor con `pendingDocs[]` (nombre de la credencial, categoría, importancia y fecha de asignación).',
    input_schema: {
      type: 'object',
      properties: {
        doctor: {
          type: 'string',
          description:
            'Filtro opcional por nombre, apellido o especialidad del doctor (ej. "Samah", "Nelvin", "Internistas").',
        },
        documento: {
          type: 'string',
          description:
            'Filtro opcional por nombre del documento/credencial o categoría (ej. "Good Standing", "Colegio", "Licenciamiento").',
        },
        soloCriticos: {
          type: 'boolean',
          description:
            'Si es true, devuelve únicamente documentos faltantes de importancia crítica.',
        },
      },
      required: [],
    },
  },

  {
    name: 'consultar_documentos_por_vencer',
    description:
      'Consulta qué doctores tienen documentos vencidos o próximos a vencer (en ventanas de 30, 60, 90 días o más). ' +
      'Úsala cuando pregunten: "¿qué doctores tienen documentos por vencer?", "¿qué vence en 30/60/90 días?", ' +
      '"¿hay documentos vencidos?", "¿cuándo vence la credencial de X?". ' +
      'Devuelve conteos por ventana (`expired`, `within30`, `within60`, `within90`, `total`) y el detalle de cada ' +
      'documento con doctor, credencial, categoría, fecha de vencimiento (`expiresAt`), días restantes y etiqueta (`remainingLabel`).',
    input_schema: {
      type: 'object',
      properties: {
        maxDays: {
          type: 'integer',
          minimum: 1,
          maximum: 3650,
          description:
            'Ventana máxima en días hacia adelante desde hoy. Por defecto 90. ' +
            'Si preguntan por vencimientos en 30 días envía 30; en 60 días envía 60; en todo el año envía 365.',
        },
        bucket: {
          type: 'string',
          enum: ['expired', '30d', '60d', '90d'],
          description:
            'Filtro opcional por urgencia: "expired" (ya vencidos), "30d" (0-30 días), "60d" (31-60 días) o "90d" (61-90 días).',
        },
        doctor: {
          type: 'string',
          description: 'Filtro opcional por nombre o especialidad del doctor.',
        },
        documento: {
          type: 'string',
          description:
            'Filtro opcional por nombre de la credencial o categoría.',
        },
      },
      required: [],
    },
  },

  {
    name: 'consultar_catalogo_credenciales',
    description:
      'Consulta el catálogo completo de tipos de credenciales y las categorías a las que pertenecen, ' +
      'incluyendo su nivel de importancia y emisores. ' +
      'Úsala cuando pregunten: "¿cuántos tipos de credenciales tenemos?", "¿qué categorías de credenciales existen?", ' +
      '"¿a qué categoría pertenece tal credencial?", "¿cuáles credenciales son críticas?", "¿quién emite tal credencial?".',
    input_schema: {
      type: 'object',
      properties: {
        categoria: {
          type: 'string',
          description:
            'Filtro opcional por nombre de categoría (ej. "Licenciamiento", "Seguros", "Educación").',
        },
        buscar: {
          type: 'string',
          description:
            'Filtro opcional para buscar una credencial por nombre, descripción o emisor.',
        },
        importancia: {
          type: 'string',
          description:
            'Filtro opcional por nivel de importancia (ej. "Crítico", "Importante", "Complementario").',
        },
      },
      required: [],
    },
  },

  {
    name: 'consultar_doctores_documentos',
    description:
      'Consulta el expediente completo de documentos de uno o varios doctores (tanto los ya subidos con fechas de ' +
      'emisión y vencimiento como los pendientes por subir). ' +
      'Úsala cuando pregunten por todos los documentos de un doctor específico, qué documentos ya subió un doctor, ' +
      'o la lista de doctores registrados con su avance.',
    input_schema: {
      type: 'object',
      properties: {
        doctor: {
          type: 'string',
          description: 'Filtro opcional por nombre o apellido del doctor.',
        },
        especialidad: {
          type: 'string',
          description: 'Filtro opcional por especialidad médica.',
        },
        estado: {
          type: 'string',
          enum: ['subido', 'pendiente'],
          description:
            'Filtro opcional para traer solo documentos "subido" o "pendiente".',
        },
      },
      required: [],
    },
  },

  {
    name: 'consultar_resumen_custodia',
    description:
      'Consulta el resumen general de Custodia: total de documentos asignados, subidos, pendientes, vigentes, ' +
      'por vencer en 90 días, vencidos, porcentaje de cumplimiento, cantidad de doctores con credenciales y ' +
      'totales del catálogo (categorías y tipos de credenciales). ' +
      'Úsala para preguntas generales como "¿cómo vamos?", "dame un resumen general" o "¿cuántos documentos hay subidos?".',
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
];
