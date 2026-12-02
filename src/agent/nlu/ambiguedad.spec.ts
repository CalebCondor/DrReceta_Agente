import {
  detectarSiglaAmbigua,
  directivaSiglaAmbigua,
  ofreceDesambiguacion,
  preguntaSiglaAmbigua,
} from './ambiguedad';

describe('detectarSiglaAmbigua', () => {
  it('detecta "LOZ" (puede ser LOS o LOC)', () => {
    const d = detectarSiglaAmbigua('compara San Lucas y Bayamon por LOZ');
    expect(d.ambigua).toBe(true);
    expect(d.sigla).toBe('LOZ');
  });

  it('detecta "loz" en minúsculas', () => {
    expect(detectarSiglaAmbigua('dame los loz del hospital X').ambigua).toBe(
      true,
    );
  });

  it('NO marca "LOS" (sigla válida: días de hospitalización)', () => {
    expect(detectarSiglaAmbigua('cuál es el LOS de San Lucas').ambigua).toBe(
      false,
    );
  });

  it('NO marca "los" (artículo español)', () => {
    expect(detectarSiglaAmbigua('dame los 5 mejores hospitales').ambigua).toBe(
      false,
    );
  });

  it('NO marca "LOC" (sigla válida: nivel de cuidado)', () => {
    expect(detectarSiglaAmbigua('filtrar por LOC ACUTE').ambigua).toBe(false);
  });

  it('NO marca una consulta sin siglas', () => {
    expect(
      detectarSiglaAmbigua('cuántos días denegados tuvo el Hospital San Lucas')
        .ambigua,
    ).toBe(false);
  });
});

describe('preguntaSiglaAmbigua', () => {
  it('en español nombra las DOS opciones', () => {
    const p = preguntaSiglaAmbigua('es');
    expect(p).toContain('LOS');
    expect(p).toContain('LOC');
    expect(p).toContain('?');
  });

  it('en inglés nombra las DOS opciones', () => {
    const p = preguntaSiglaAmbigua('en');
    expect(p).toContain('LOS');
    expect(p).toContain('LOC');
  });
});

describe('directivaSiglaAmbigua', () => {
  it('prohíbe asumir y prohíbe llamar tools', () => {
    const d = directivaSiglaAmbigua('es');
    expect(d).toContain('NO asumas');
    expect(d).toContain('herramienta');
  });
});

describe('ofreceDesambiguacion', () => {
  it('acepta una pregunta que nombra LAS DOS opciones', () => {
    expect(
      ofreceDesambiguacion(
        '¿Te refieres a días de hospitalización (LOS) o a nivel de cuidado (LOC: ACUTE/SNF)?',
      ),
    ).toBe(true);
  });

  it('RECHAZa una respuesta que solo menciona LOS (asumió una)', () => {
    expect(
      ofreceDesambiguacion(
        '"días perdidos" en LOZ corresponde a los días denegados sobre los días de hospitalización del período.',
      ),
    ).toBe(false);
  });

  it('RECHAZa una respuesta que solo menciona LOC', () => {
    expect(
      ofreceDesambiguacion('Filtré por nivel de cuidado ACUTE como pediste.'),
    ).toBe(false);
  });

  it('RECHAZa una respuesta vacía', () => {
    expect(ofreceDesambiguacion('')).toBe(false);
  });
});
