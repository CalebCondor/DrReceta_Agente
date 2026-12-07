import { revisarExactitud } from './exactitud';

describe('revisarExactitud · sinónimos financieros', () => {
  it('interpreta "cuanto dinero hizo que no se facture" como monto perdido y NO monto facturado', () => {
    const pregunta =
      'Cuanto dinero hizo que no se facture el auditor fiorimar?';

    const ok = revisarExactitud(
      pregunta,
      'Fiorimar Raya tuvo $25,600.00 en facturación perdida.\nEn 2026, todos los hospitales, todos los planes y niveles de cuidado.',
    );
    expect(ok.pedidas).toEqual(['monto perdido']);
    expect(ok.extras).toEqual([]);

    const mal = revisarExactitud(
      pregunta,
      'Fiorimar Raya facturó $1,735,000.00.\nEn 2026, todos los hospitales, todos los planes y niveles de cuidado.',
    );
    expect(mal.pedidas).toEqual(['monto perdido']);
    expect(mal.extras).toContain('monto facturado');
  });

  it('interpreta "dejó de facturar" y "no se facturó" como monto perdido', () => {
    const r1 = revisarExactitud(
      '¿Cuánto dejó de facturar el Hospital San Lucas?',
      'El Hospital San Lucas dejó de facturar $56,744.00.',
    );
    expect(r1.pedidas).toEqual(['monto perdido']);
    expect(r1.extras).toEqual([]);

    const r2 = revisarExactitud(
      '¿Cuánto no se facturó en 2026?',
      'La facturación perdida fue de $81,573.00.',
    );
    expect(r2.pedidas).toEqual(['monto perdido']);
    expect(r2.extras).toEqual([]);
  });

  it('reconoce facturación esperada y sus sinónimos', () => {
    const r1 = revisarExactitud(
      '¿Cuál es la facturación esperada del Hospital San Lucas?',
      'Facturación esperada: $139,256.00.',
    );
    expect(r1.pedidas).toEqual(['facturación esperada']);
    expect(r1.extras).toEqual([]);

    const r2 = revisarExactitud(
      '¿Cuánto se pudo haber facturado si todos los días hubieran sido aprobados?',
      'Facturación esperada: $139,256.00.',
    );
    expect(r2.pedidas).toEqual(['facturación esperada']);
    expect(r2.extras).toEqual([]);
  });

  it('sigue reconociendo preguntas afirmativas de facturación como monto facturado', () => {
    const r = revisarExactitud(
      '¿Cuánto facturó Fiorimar Raya?',
      'Fiorimar Raya facturó $1,735,000.00.',
    );
    expect(r.pedidas).toEqual(['monto facturado']);
    expect(r.extras).toEqual([]);
  });
});
