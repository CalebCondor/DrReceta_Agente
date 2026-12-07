// src/agent/nlu/exactitud.ts
// ───────────────────────────────────────────────────────────────────────────
// VERIFICACIÓN DE "RESPUESTA EXACTA"
//
// El usuario pide UNA cosa. La IA debe entregar ESA cosa y nada más.
//
// Este módulo es el detector DETERMINISTA de esa regla: compara las métricas
// que el usuario pidió con las métricas que la respuesta realmente entrega y
// marca como EXTRAS las que nadie pidió (días, %, montos, totales, conteos,
// determinaciones, días de hospitalización…).
//
// Complementa (no reemplaza) al prompt:
//   · el prompt (bloque "RESPUESTA EXACTA" de `system.ts` + el bloque que se
//     añade a cada tool en `tools.ts`) le dice al modelo QUÉ hacer;
//   · este detector lo VERIFICA y, cuando el modelo se pasa, obliga a corregir
//     antes de llegar al usuario (ver `agent.service.ts`).
//
// LA LÍNEA DE FILTROS APLICADOS NO ES UNA MÉTRICA EXTRA: es el único bloque
// informativo que la IA puede añadir aparte de lo pedido. Se excluye del
// análisis antes de comparar.
//
// ═════════════════════════════════════════════════════════════════════════
//  ALGORITMO
//
//  1) La respuesta se parte en LÍNEAS. Cada línea se lee como una secuencia
//     de ÍTEMS: RÓTULOS (la palabra que dice QUÉ es) y VALORES (la cifra).
//  2) Cada VALOR se asocia al RÓTULO con el que es "vecino" en esa secuencia.
//     El TIPO del valor desambigua la familia:
//        `$` → variante MONTO   ·   `%` → variante PORCENTAJE   ·   `N` → DÍAS
//     Así "días denegados: 133" es DÍAS y "denegado $3,200" es DINERO, sin
//     reglas especiales.
//  3) Cuando la línea tiene un solo rótulo, ese rótulo manda para toda la
//     línea. Cuando tiene varios, el vecino decide; si hay varios candidatos,
//     gana el que NO está detrás de un ":" (el "rótulo: valor" explícito).
//  4) Si una línea no tiene rótulo, hereda el de la línea anterior (títulos
//     del estilo "Facturación final por hospital:" seguidos de la lista). El
//     heredado NO se borra con una línea en blanco: solo lo reemplaza una
//     línea que trae su propio rótulo.
//
//  Una métrica cuenta como entregada solo si su rótulo está asociado a un
//  VALOR. Una mención suelta en prosa NO cuenta.
//
//  Esto evita los falsos positivos habituales:
//    · un año ("2026") no es un valor de negocio;
//    · un "$" que pertenece a otra línea no se le "presta" a este rótulo;
//    · la línea de filtros no aporta valores.
//
//  Si el mensaje del usuario NO nombra ninguna métrica, no se valida nada
//  (no hay forma de saber qué quería exactamente).
// ═════════════════════════════════════════════════════════════════════════

/** Tipo de valor: dinero, porcentaje o número (días / conteos). */
type TipoValor = 'monto' | 'porcentaje' | 'numero';

interface Familia {
  /** Identificador de la familia. */
  id: string;
  /** Variante numérica (días / conteos). */
  numero?: string;
  /** Variante monetaria. */
  monto?: string;
  /** Variante porcentual. */
  pct?: string;
  /** Rótulos que identifican la familia. */
  rotulos: RegExp[];
  /** Rótulos "flexibles": se asocian aunque haya otro rótulo en medio. */
  rotulosFlexibles?: RegExp[];
  /** Raíz léxica con la que el usuario nombra la métrica. */
  stem: RegExp;
  /** true si la familia es de porcentajes. */
  esPorcentaje?: boolean;
}

const FAMILIAS: Familia[] = [
  {
    // Va PRIMERO: "facturación esperada" (antes "potencial recuperable") es lo
    // que se pudo haber facturado si todos los días hubieran sido aprobados.
    id: 'facturacion_esperada',
    monto: 'facturación esperada',
    rotulos: [
      /facturaci[óo]n\s+esperada/i,
      /potencial\s+recuperable/i,
      /oportunidad\s+perdida/i,
      /ingreso\s+perdido/i,
      /techo\s+facturable/i,
    ],
    stem: /\b(?:facturaci[óo]n\s+esperada|se\s+pudo\s+haber\s+facturado|si\s+todos\s+los\s+d[ií]as\s+hubieran\s+sido\s+aprobados|techo\s+facturable|potencial|oportunidad\s+perdida|ingreso\s+perdido)\b/i,
  },
  {
    id: 'dias_denegados',
    numero: 'días denegados',
    monto: 'monto denegado',
    pct: '% de denegación',
    esPorcentaje: true,
    rotulos: [/deneg\w*/i, /negad\w*/i],
    stem: /\b(?:deneg\w*|negad\w*)\b/i,
  },
  {
    id: 'dias_aprobados',
    numero: 'días aprobados',
    monto: 'monto aprobado',
    pct: '% de aprobación',
    esPorcentaje: true,
    rotulos: [/aprob\w*/i],
    stem: /\baprob\w*\b/i,
  },
  {
    id: 'dias_recuperados',
    numero: 'días recuperados',
    monto: 'monto recuperado',
    pct: '% de recuperación',
    esPorcentaje: true,
    rotulos: [/recuper\w*/i, /recobr\w*/i],
    stem: /\b(?:recuper\w*|recobr\w*)\b/i,
  },
  {
    id: 'dias_hospitalizacion',
    numero: 'días de hospitalización (LOS)',
    // "LOS" es una sigla: NO puede ser case-insensitive (sería "los").
    rotulos: [
      /d[ií]as?\s+(?:de\s+)?(?:estancia|hospitalizaci[óo]n)/i,
      /\bLOS\b/,
    ],
    stem: /\b(?:estancia|[Hh]ospitalizaci[óo]n|LOS)\b/,
  },
  {
    id: 'monto_perdido',
    monto: 'monto perdido',
    pct: '% de pérdida',
    esPorcentaje: true,
    rotulos: [
      /facturaci[óo]n\s+perdida/i,
      /monto\s+perdido/i,
      /dinero\s+perdido/i,
      /no\s+(?:se\s+)?factur\w*/i,
      /dej[óo]\s+de\s+factur\w*/i,
      /sin\s+factur\w*/i,
      /p[eé]rdid\w*/i,
      /perdi\w*/i,
    ],
    stem: /\b(?:perdi\w*|pierd\w*|p[eé]rdid\w*|hizo\s+que\s+no\s+(?:se\s+)?factur\w*|no\s+(?:se\s+)?factur\w*|dej[óo]\s+de\s+factur\w*|sin\s+factur\w*|no\s+pudo\s+factur\w*|impidi[óo]\s+(?:que\s+se\s+)?factur\w*|dej[óo]\s+de\s+(?:recibir|ingresar|cobrar))\b/i,
  },
  {
    id: 'monto_facturado',
    monto: 'monto facturado',
    pct: '% de facturación',
    esPorcentaje: true,
    // "facturación perdida", "facturación esperada" y facturación negada
    // ("no se facturó", "dejó de facturar", "sin facturar") son de OTRA familia.
    rotulos: [
      /(?<!\bno\s)(?<!\bno\s+se\s)(?<!\bsin\s)\bfacturad\w*/i,
      /(?<!\bno\s)(?<!\bno\s+se\s)(?<!\bdej[óo]\s+de\s)(?<!\bsin\s)\bfactur[óo](?!\w)/i,
      /facturaci[óo]n(?!\s+(?:perd|esperad)\w*)/i,
    ],
    stem: /\bfactur\w*\b/i,
  },
  {
    // "Total" solo cuenta como métrica si el valor es DINERO: "Total:
    // $81,573.00" es un agregado que el usuario no pidió. Con un número de
    // días, "total" es una palabra de la frase, no una métrica.
    id: 'total_global',
    monto: 'total global',
    rotulos: [],
    rotulosFlexibles: [/\btotal(?:es)?\b/i],
    stem: /\btotal(?:es)?\b/i,
  },
  {
    id: 'conteo_auditorias',
    numero: 'número de casos/auditorías',
    rotulos: [/auditor[ií]as?\b/i, /\bcasos\b/i],
    stem: /\b(?:auditor[ií]a\w*|casos)\b/i,
  },
  {
    id: 'determinaciones',
    numero: 'determinaciones adversas / conceptos',
    monto: 'determinaciones adversas / conceptos',
    pct: 'determinaciones adversas / conceptos',
    rotulos: [
      /determinaci[óo]n\w*/i,
      /conceptos?\b/i,
      /motivos?\b/i,
      /raz[óo]n\w*/i,
    ],
    stem:
      /\b(?:determinaci[óo]n\w*|conceptos?|motivo\w*|raz[óo]n\w*)\b/i,
  },
];

/*──────────────────────────────────────────────────────────────────────────
  TOKENIZACIÓN
  ───────────────────────────────────────────────────────────────────────────*/

interface Valor {
  ini: number;
  fin: number;
  tipo: TipoValor;
}

interface Rotulo {
  familia: Familia;
  ini: number;
  fin: number;
  flexible: boolean;
}

/**
 * Extrae los valores de una línea: dinero (`$1,234.00`), porcentajes
 * (`41.59%`) y números sueltos (`133`).
 *
 * · Los años (1900–2999) NO son valores.
 * · Las fechas (ISO y dd/mm/aaaa) NO son valores: se ENMASCARAN antes de
 *   buscar números, para que "01/01/2026" no se lea como tres números
 *   sueltos (01, 01 y 2026).
 * · El número pegado a un `%` es porcentaje, no un número suelto.
 * · El número pegado a un `$` es dinero, no un número suelto.
 */
function extraerValores(linea: string): Valor[] {
  const valores: Valor[] = [];
  const ocupado = new Uint8Array(linea.length);

  const marcar = (ini: number, fin: number) => {
    for (let i = ini; i < fin; i++) ocupado[i] = 1;
  };

  // Las fechas se enmascaran (se sustituyen por espacios) ANTES de buscar
  // números: así "01/01/2026" no aporta el 01, el 01 ni el 2026.
  const limpia = linea
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (s) => ' '.repeat(s.length))
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, (s) => ' '.repeat(s.length));

  // 1) DINERO
  const reDinero = /\$\s?\d[\d.,]*/g;
  let m: RegExpExecArray | null;
  while ((m = reDinero.exec(limpia)) !== null) {
    valores.push({ ini: m.index, fin: m.index + m[0].length, tipo: 'monto' });
    marcar(m.index, m.index + m[0].length);
  }

  // 2) PORCENTAJES
  const rePct = /\d[\d.,]*\s?%/g;
  while ((m = rePct.exec(limpia)) !== null) {
    let solapa = false;
    for (let i = m.index; i < m.index + m[0].length; i++) {
      if (ocupado[i]) solapa = true;
    }
    if (solapa) continue;
    valores.push({
      ini: m.index,
      fin: m.index + m[0].length,
      tipo: 'porcentaje',
    });
    marcar(m.index, m.index + m[0].length);
  }

  // 3) NÚMEROS SUELTOS
  const reNum = /\d[\d.,]*/g;
  while ((m = reNum.exec(limpia)) !== null) {
    let solapa = false;
    for (let i = m.index; i < m.index + m[0].length; i++) {
      if (ocupado[i]) solapa = true;
    }
    if (solapa) continue;

    const numero = m[0];
    // Año: 4 dígitos exactos entre 1900 y 2999.
    if (/^\d{4}$/.test(numero)) {
      const n = Number(numero);
      if (n >= 1900 && n <= 2999) continue;
    }

    valores.push({
      ini: m.index,
      fin: m.index + numero.length,
      tipo: 'numero',
    });
    marcar(m.index, m.index + numero.length);
  }

  return valores;
}

/** Extrae los rótulos (nombres de métrica) de una línea. */
function extraerRotulos(linea: string): Rotulo[] {
  const rotulos: Rotulo[] = [];
  for (const familia of FAMILIAS) {
    for (const [lista, flexible] of [
      [familia.rotulos, false],
      [familia.rotulosFlexibles ?? [], true],
    ] as Array<[RegExp[], boolean]>) {
      for (const rotulo of lista) {
        const flags = rotulo.flags.includes('g')
          ? rotulo.flags
          : rotulo.flags + 'g';
        const re = new RegExp(rotulo.source, flags);
        let r: RegExpExecArray | null;
        while ((r = re.exec(linea)) !== null) {
          if (r[0].length === 0) {
            re.lastIndex++;
            continue;
          }
          rotulos.push({
            familia,
            ini: r.index,
            fin: r.index + r[0].length,
            flexible,
          });
        }
      }
    }
  }
  return rotulos.sort((a, b) => a.ini - b.ini);
}

/**
 * ¿La línea es la de "filtros aplicados"? Ahí los nombres de métricas son
 * RÓTULOS (el indicador consultado), no valores entregados.
 */
function esLineaDeFiltros(linea: string): boolean {
  return (
    /\bfiltros?\b|\bcontexto\b|\bindicador\b/i.test(linea) ||
    /^\s*(en|para|durante)\s+\d{4}\b/i.test(linea)
  );
}

/** Etiqueta de la variante de la familia según el tipo de valor. */
function etiquetaDe(familia: Familia, tipo: TipoValor): string | null {
  if (tipo === 'monto') return familia.monto ?? null;
  if (tipo === 'porcentaje') return familia.pct ?? null;
  return familia.numero ?? null;
}

/**
 * Asocia los VALORES de una línea con los RÓTULOS de esa línea.
 *
 * Devuelve el conjunto de métricas que la línea "entrega".
 */
function metricasDeLinea(linea: string, heredar: Familia | null): string[] {
  const lineas = linea.trim();
  if (!lineas) return [];

  const valores = extraerValores(lineas);
  const rotulos = extraerRotulos(lineas);
  if (valores.length === 0) return [];

  // Rótulos flexibles: se asocian al valor más cercano de la línea aunque
  // haya otro rótulo en medio (ej.: "Total perdido: $81,573.00").
  const flexibles = rotulos.filter((r) => r.flexible);
  const rigidos = rotulos.filter((r) => !r.flexible);

  const entregadas = new Set<string>();

  const registrar = (familia: Familia, valor: Valor) => {
    const etiqueta = etiquetaDe(familia, valor.tipo);
    if (etiqueta) entregadas.add(etiqueta);
  };

  // ── Rótulos flexibles: siempre se asocian ──────────────────────────────
  for (const rot of flexibles) {
    // El valor más cercano SIN otro valor en medio.
    let mejor: Valor | null = null;
    let mejorDist = Infinity;
    for (const v of valores) {
      let hayOtro = false;
      for (const o of valores) {
        if (o === v) continue;
        const oIni = o.ini;
        const oFin = o.fin;
        const desde = Math.min(rot.fin, v.ini);
        const hasta = Math.max(rot.ini, v.fin);
        if (oFin > desde && oIni < hasta) {
          hayOtro = true;
          break;
        }
      }
      if (hayOtro) continue;
      const dist = Math.abs(
        v.ini < rot.ini ? rot.ini - v.fin : v.ini - rot.fin,
      );
      if (dist < mejorDist) {
        mejorDist = dist;
        mejor = v;
      }
    }
    if (mejor) registrar(rot.familia, mejor);
  }

  if (rigidos.length === 0) {
    // Sin rótulos rígidos: hereda el de la línea anterior.
    if (heredar) {
      for (const v of valores) registrar(heredar, v);
    }
    return [...entregadas];
  }

  if (rigidos.length === 1) {
    // Un solo rótulo: manda para toda la línea.
    for (const v of valores) registrar(rigidos[0].familia, v);
    return [...entregadas];
  }

  // ── Varios rótulos: el vecino decide ───────────────────────────────────
  // Se recorren los ítems (rótulos + valores) en orden de posición.
  type Item =
    | { tipo: 'rotulo'; ini: number; fin: number; rot: Rotulo }
    | { tipo: 'valor'; ini: number; fin: number; val: Valor };

  const items: Item[] = [
    ...rigidos.map<Item>((r) => ({
      tipo: 'rotulo',
      ini: r.ini,
      fin: r.fin,
      rot: r,
    })),
    ...valores.map<Item>((v) => ({
      tipo: 'valor',
      ini: v.ini,
      fin: v.fin,
      val: v,
    })),
  ].sort((a, b) => a.ini - b.ini);

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.tipo !== 'valor') continue;

    const previo = i > 0 ? items[i - 1] : null;
    const siguiente = items[i + 1] ?? null;

    const candPrevio = previo && previo.tipo === 'rotulo' ? previo : null;
    const candSiguiente =
      siguiente && siguiente.tipo === 'rotulo' ? siguiente : null;

    if (!candPrevio && !candSiguiente) continue;

    let elegido: Rotulo | null = null;
    if (candPrevio && candSiguiente) {
      // El "rótulo: valor" explícito (con ":") gana: es el patrón que usa
      // el modelo para etiquetar un campo.
      const gapPrevio = lineas.slice(candPrevio.fin, item.ini);
      const gapSiguiente = lineas.slice(item.fin, candSiguiente.ini);
      if (gapPrevio.includes(':')) elegido = candPrevio.rot;
      else if (gapSiguiente.includes(':')) elegido = candSiguiente.rot;
      else elegido = candSiguiente.rot;
    } else if (candSiguiente) {
      elegido = candSiguiente.rot;
    } else if (candPrevio) {
      elegido = candPrevio.rot;
    }

    if (elegido) registrar(elegido.familia, item.val);
  }

  return [...entregadas];
}

/*──────────────────────────────────────────────────────────────────────────
  MÉTRICAS PEDIDAS POR EL USUARIO
  ───────────────────────────────────────────────────────────────────────────*/

/** El mensaje del usuario habla de DÍAS (no de dinero). */
const MENCIONA_DIAS = /\b(?:d[ií]as?|estancia|hospitalizaci[óo]n)\b/i;
/** El mensaje del usuario habla de DINERO. */
const MENCIONA_DINERO =
  /(?:\$|\bdinero\b|\bplata\b|\bmonto\w*\b|\bimporte\w*\b|\bfactur\w*\b|\bcosto\w*\b|\bvalor\w*\b)/i;
/** El mensaje del usuario habla de un PORCENTAJE. */
const MENCIONA_PORCENTAJE = /\bporcentaje\b|%|\btasa\b/i;

function metricasPedidasPor(pedido: string): Set<string> {
  const pedidas = new Set<string>();
  const hablaDias = MENCIONA_DIAS.test(pedido);
  const hablaDinero = MENCIONA_DINERO.test(pedido);
  const pct = MENCIONA_PORCENTAJE.test(pedido);
  let pideDeterminaciones = false;

  // Copia del pedido sin frases de facturación perdida/esperada/negada, para
  // que `monto_facturado.stem` (`/\bfactur\w*\b/i`) NO se dispare cuando el
  // usuario pregunta por "facturación perdida", "facturación esperada" o
  // "cuánto no se facturó / dejó de facturar".
  const pedidoParaFacturado = pedido
    .replace(/\bfacturaci[óo]n\s+(?:perd\w*|esperad\w*)\b/gi, ' ')
    .replace(/\bse\s+pudo\s+haber\s+facturado\b/gi, ' ')
    .replace(/\bhizo\s+que\s+no\s+(?:se\s+)?factur\w*\b/gi, ' ')
    .replace(/\bno\s+(?:se\s+)?factur\w*\b/gi, ' ')
    .replace(/\bdej[óo]\s+de\s+factur\w*\b/gi, ' ')
    .replace(/\bsin\s+factur\w*\b/gi, ' ')
    .replace(/\bno\s+pudo\s+factur\w*\b/gi, ' ')
    .replace(/\bimpidi[óo]\s+(?:que\s+se\s+)?factur\w*\b/gi, ' ');

  // Copia del pedido sin la cláusula hipotética de facturación esperada, para
  // que "si todos los días hubieran sido aprobados" no dispare `dias_aprobados`.
  const pedidoParaAprobados = pedido.replace(
    /\bsi\s+todos\s+los\s+d[ií]as\s+hubieran\s+sido\s+aprobados\b/gi,
    ' ',
  );

  for (const familia of FAMILIAS) {
    const textoEval =
      familia.id === 'monto_facturado'
        ? pedidoParaFacturado
        : familia.id === 'dias_aprobados'
          ? pedidoParaAprobados
          : pedido;
    if (!familia.stem.test(textoEval)) continue;

    if (familia.id === 'determinaciones') {
      pideDeterminaciones = true;
      continue;
    }

    if (pct && familia.pct) {
      // El usuario pidió un PORCENTAJE de esta familia: solo se acepta esa
      // variante (salvo que además mencione días o dinero).
      pedidas.add(familia.pct);
      if (hablaDias && familia.numero) pedidas.add(familia.numero);
      if (hablaDinero && familia.monto) pedidas.add(familia.monto);
      continue;
    }

    // Familia con variantes por tipo (denegado / aprobado / recuperado):
    // si el usuario no aclara días vs. dinero, se aceptan AMBAS.
    if (familia.numero && familia.monto) {
      if (hablaDias && !hablaDinero) pedidas.add(familia.numero);
      else if (hablaDinero && !hablaDias) pedidas.add(familia.monto);
      else {
        pedidas.add(familia.numero);
        pedidas.add(familia.monto);
      }
    } else if (familia.monto) {
      pedidas.add(familia.monto);
    } else if (familia.numero) {
      pedidas.add(familia.numero);
    }
  }

  if (pideDeterminaciones) {
    pedidas.add('determinaciones adversas / conceptos');
    // Un ranking de determinaciones SIEMPRE viene con su métrica de orden:
    // "la más frecuente" se mide por DÍAS DENEGADOS y "la que más costó" por
    // MONTO PERDIDO. El usuario no repite la métrica, así que se aceptan
    // ambas (de lo contrario se rechazaría una respuesta correcta).
    pedidas.add('días denegados');
    pedidas.add('monto perdido');
  }

  return pedidas;
}

export interface RevisionExactitud {
  /** Etiquetas de las métricas que el usuario pidió (o que se le entienden). */
  pedidas: string[];
  /** Etiquetas de las métricas que la respuesta entregó con valor. */
  entregadas: string[];
  /** Etiquetas de las métricas entregadas que el usuario NO pidió. */
  extras: string[];
}

/**
 * Revisa si la respuesta se ciñe exactamente a lo pedido.
 *
 * Si el mensaje del usuario no nombra ninguna métrica, no hay nada que
 * validar: `extras` vuelve vacío.
 */
export function revisarExactitud(
  mensajeUsuario: string,
  respuesta: string,
): RevisionExactitud {
  const pedido = (mensajeUsuario ?? '').trim();
  const texto = (respuesta ?? '').replace(/<[^>]*>/g, ' ');

  const pedidas = metricasPedidasPor(pedido);
  if (pedidas.size === 0) {
    return { pedidas: [], entregadas: [], extras: [] };
  }

  // Porcentaje GENÉRICO: el usuario dijo "%" / "porcentaje" / "tasa" pero NO
  // dijo de cuál → se aceptan todos los porcentajes.
  const pctGenerico =
    MENCIONA_PORCENTAJE.test(pedido) &&
    !FAMILIAS.some((f) => f.esPorcentaje && f.stem.test(pedido));
  // "¿Cuánto queda por recuperar?" → la fórmula PERDIDO − RECUPERADO.
  const pendiente =
    /\bqueda\s+por\s+recuperar/i.test(pedido) ||
    /\bpor\s+recuperar/i.test(pedido) ||
    /\bpendiente\w*/i.test(pedido) ||
    /\bfalta\s+por\s+recuperar/i.test(pedido) ||
    /\bse\s+puede\s+recuperar/i.test(pedido);

  // Lectura línea a línea: cada línea aporta sus métricas y deja el rótulo
  // "heredado" para las líneas siguientes (títulos del estilo "Facturación
  // final por hospital:" seguidos de la lista). El heredado SOLO se reemplaza
  // cuando la línea trae su propio rótulo: una línea en blanco o una que no
  // nombra métrica alguna NO lo borra (si no, el título se perdería).
  const entregadas = new Set<string>();
  let heredar: Familia | null = null;
  for (const linea of texto.split('\n')) {
    if (esLineaDeFiltros(linea)) {
      heredar = null;
      continue;
    }
    const metricas = metricasDeLinea(linea, heredar);
    for (const m of metricas) entregadas.add(m);

    const rotulos = extraerRotulos(linea);
    const rigidos = rotulos.filter((r) => !r.flexible);
    if (rigidos.length > 0) {
      heredar = rigidos[rigidos.length - 1].familia;
    }
  }

  const extras: string[] = [];
  for (const etiqueta of entregadas) {
    if (pedidas.has(etiqueta)) continue;
    if (pctGenerico && etiqueta.startsWith('%')) continue;
    if (
      pendiente &&
      (etiqueta === 'monto perdido' || etiqueta === 'monto recuperado')
    ) {
      continue;
    }
    extras.push(etiqueta);
  }

  return {
    pedidas: [...pedidas],
    entregadas: [...entregadas],
    extras,
  };
}

/**
 * Mensaje de corrección que se inyecta en el historial cuando la respuesta se
 * pasó de largo. Es explícito y accionable: qué quitar, qué dejar y cómo
 * cerrar.
 */
export function mensajeCorreccionExactitud(rev: RevisionExactitud): string {
  const lineas: string[] = [
    '[SISTEMA — RESPUESTA EXACTA] Tu respuesta anterior entregó MÉTRICAS QUE EL USUARIO NO PIDIÓ.',
    '',
  ];

  if (rev.pedidas.length > 0) {
    lineas.push(`El usuario pidió: ${rev.pedidas.join(', ')}.`);
  } else {
    lineas.push('El usuario pidió una sola cosa.');
  }

  lineas.push(
    `Añadiste sin que las pidiera: ${rev.extras.join(', ')}.`,
    '',
    'REESCRIBE la respuesta así:',
    '  1) SOLO la métrica que pidió el usuario, con el desglose y el período que pidió.',
    '  2) Una línea final con los FILTROS aplicados (indicador, período, hospital(es),',
    '     plan(es), nivel de cuidado). Esa línea SÍ se mantiene: es la única',
    '     información extra que se permite.',
    '  3) NADA más: sin otras métricas, sin totales, sin porcentajes que no pidió,',
    '     sin determinaciones, sin conteos, sin comparaciones, sin interpretaciones,',
    '     sin conclusiones y SIN ofrecer datos adicionales al final.',
    '',
    'No cambies las cifras de lo que sí pidió: reutiliza exactamente los mismos',
    'valores que devolvió la herramienta.',
  );

  return lineas.join('\n');
}
