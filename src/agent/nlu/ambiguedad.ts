// src/agent/nlu/ambiguedad.ts
// ───────────────────────────────────────────────────────────────────────────
// SIGLAS AMBIGUAS — "LOZ" puede ser LOS o LOC.
//
// DOS COSAS DISTINTAS que se escriben casi igual:
//
//   LOS = Length of Stay = DÍAS DE HOSPITALIZACIÓN → es un INDICADOR
//         (lo que SE MIDE: `totalLos`, `porcentajeSobreLos`).
//
//   LOC = Level of Care = NIVEL DE CUIDADO = ACUTE | SNF → es un FILTRO
//         (el parámetro `loc` de las tools: por QUÉ datos traes).
//
// Si el usuario escribe "LOZ" no hay forma de saber cuál quiso, y adivinar
// devuelve el dato equivocado: o contesta días de hospitalización cuando
// preguntaba por nivel de cuidado, o filtra por ACUTE/SNF cuando preguntaba
// por días. Una pregunta de desambiguación cuesta un turno; adivinar cuesta
// una respuesta equivocada.
//
// Se corta en DOS niveles (igual que el alcance de datos):
//   · el PROMPT le dice al modelo que pregunte;
//   · este código detecta la sigla y fuerza la pregunta canónica.
// ───────────────────────────────────────────────────────────────────────────

/**
 * Siglas mal tecleadas que NO se pueden resolver por sí solas.
 *
 * "los"/"LOS" y "loc"/"LOC" NO entran: cada una tiene un significado propio
 * y definido (días de hospitalización / nivel de cuidado). Sólo las formas
 * que no corresponden a ninguna de las dos.
 *
 * Sin flag `i` el patrón no matchearía "loz" en minúsculas; con `i` tampoco
 * matchea "los" porque `s` no está en la clase `[ZX]` — el artículo español
 * "los" queda fuera, igual que "LOS" (que sí es la sigla válida).
 */
const SIGLA_AMBIGUA = /\bLO[ZX]\b/i;

export interface DeteccionSiglaAmbigua {
  /** true si el mensaje trae una sigla que puede ser LOS o LOC. */
  ambigua: boolean;
  /** La sigla tal como la escribió el usuario (para poder citarla). */
  sigla: string;
}

/**
 * Detecta una sigla ambigua en el mensaje del usuario.
 */
export function detectarSiglaAmbigua(mensaje: string): DeteccionSiglaAmbigua {
  const m = (mensaje ?? '').match(SIGLA_AMBIGUA);
  return { ambigua: !!m, sigla: m ? m[0] : '' };
}

/**
 * La respuesta menciona la opción LOS (días de hospitalización).
 *
 * `\bLOS\b` SIN flag `i` a propósito: con `i` matchearía el artículo
 * español "los" y cualquier respuesta con esa palabra contaría como
 * desambiguación.
 */
const MENCIONA_LOS = /\bLOS\b|d[ií]as de hospitalizaci[óo]n/i;

/** La respuesta menciona la opción LOC (nivel de cuidado). */
const MENCIONA_LOC = /\bLOC\b|nivel de cuidado|\bACUTE\b|\bSNF\b/i;

/**
 * ¿La respuesta REALMENTE desambiguó, o se quedó en una sola lectura?
 *
 * Exige que nombre LAS DOS opciones. Si solo habla de días de
 * hospitalización (o solo de nivel de cuidado), es que asumió una — y
 * asumir es justo lo que hay que impedir. Una pregunta de desambiguación
 * siempre menciona las dos.
 */
export function ofreceDesambiguacion(texto: string): boolean {
  if (!texto || !texto.trim()) return false;
  return MENCIONA_LOS.test(texto) && MENCIONA_LOC.test(texto);
}

/**
 * Pregunta canónica de desambiguación. Es la respuesta correcta cuando la
 * sigla es ambigua: una sola frase, con las dos opciones explícitas.
 */
export function preguntaSiglaAmbigua(idioma: 'es' | 'en' = 'es'): string {
  if (idioma === 'en') {
    return (
      'Just to confirm: do you mean hospitalization days (LOS) or level of care ' +
      '(LOC: ACUTE/SNF)? They are different things: LOS is what gets measured, ' +
      'and level of care is what filters the data.'
    );
  }
  return (
    'Para confirmarte: ¿te refieres a días de hospitalización (LOS) o a ' +
    'nivel de cuidado (LOC / Level of Care: ACUTE/SNF)? Son cosas distintas: LOS ' +
    'es lo que se mide y el nivel de cuidado es el filtro que se aplica.'
  );
}

/**
 * Nota dinámica del system prompt para el turno con sigla ambigua.
 */
export function directivaSiglaAmbigua(idioma: 'es' | 'en' = 'es'): string {
  if (idioma === 'en') {
    return [
      '⚠️ THE USER USED AN AMBIGUOUS ABBREVIATION (LOS or LOC):',
      'RULES FOR THIS TURN:',
      '1. Do NOT assume which one it is.',
      '2. Do NOT call any data tool: the wrong reading returns the wrong data.',
      '3. Ask ONE short question naming both options:',
      '   hospitalization days (LOS, the metric) or level of care (ACUTE/SNF,',
      '   the filter).',
      '4. Do not ask for anything else (period, hospital, plan): those are',
      '   inferred by default.',
    ].join('\n');
  }

  return [
    '⚠️ EL USUARIO USA UNA SIGLA AMBIGUA (puede ser LOS o LOC):',
    'REGLAS PARA ESTE TURNO:',
    '1. NO asumas cuál es.',
    '2. NO llames a ninguna herramienta de datos: la lectura equivocada',
    '   devuelve el dato equivocado.',
    '3. Haz UNA sola pregunta corta nombrando las dos opciones:',
    '   días de hospitalización (LOS, el indicador) o nivel de cuidado',
    '   (ACUTE/SNF, el filtro).',
    '4. NO preguntes nada más (período, hospital, plan): se infieren por',
    '   defecto.',
  ].join('\n');
}
