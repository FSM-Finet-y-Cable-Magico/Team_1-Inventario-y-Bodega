import {
  EscaneoService,
  normalizarMac,
  normalizarSerie,
} from './escaneo.service';

describe('EscaneoService', () => {
  const yo = { id_usuario: 1, id_empresa: 1, roles: ['ADMIN'] };
  const otro = { id_usuario: 2, id_empresa: 1, roles: ['ADMIN'] };
  let svc: EscaneoService;
  beforeEach(() => (svc = new EscaneoService()));

  it('normaliza MAC en formatos habituales', () => {
    expect(normalizarMac('a1b2c3d4e5f6')).toBe('A1:B2:C3:D4:E5:F6');
    expect(normalizarMac('A1-B2-C3-D4-E5-F6')).toBe('A1:B2:C3:D4:E5:F6');
    expect(normalizarMac('a1b2.c3d4.e5f6')).toBe('A1:B2:C3:D4:E5:F6');
    expect(normalizarMac('MAC: A1B2C3D4E5F6')).toBe('A1:B2:C3:D4:E5:F6');
    expect(normalizarMac('ZTEG12345678')).toBeNull();
  });

  it('normaliza series quitando prefijos y espacios', () => {
    expect(normalizarSerie(' s/n: zteg 1234 ')).toBe('ZTEG1234');
    expect(normalizarSerie('SN:48575443ABCD')).toBe('48575443ABCD');
  });

  it('el móvil ve la sesión más reciente de la misma cuenta y no la de otra', () => {
    svc.abrir(yo, { contexto: 'unidad' });
    const b = svc.abrir(yo, { contexto: 'recepcion', etiqueta: 'OI-0001' });
    expect(svc.activa(yo)?.id_sesion).toBe(b.id_sesion);
    expect(svc.activa(otro)).toBeNull();
  });

  it('detecta MAC o serie y el escritorio recibe solo las nuevas', () => {
    const s = svc.abrir(yo, { contexto: 'unidad' });
    expect(
      svc.registrarLectura(s.id_sesion, yo, { valor: '001122AABBCC' }).campo,
    ).toBe('mac');
    expect(
      svc.registrarLectura(s.id_sesion, yo, { valor: 'zte-0001' }).campo,
    ).toBe('serie');
    expect(svc.lecturas(s.id_sesion, yo, 0).nuevas).toHaveLength(2);
    const r = svc.lecturas(s.id_sesion, yo, 1);
    expect(r.nuevas.map((l) => l.valor)).toEqual(['ZTE-0001']);
  });

  it('rechaza series inválidas, MAC en recepción y sesiones ajenas', () => {
    const s = svc.abrir(yo, { contexto: 'recepcion' });
    expect(() =>
      svc.registrarLectura(s.id_sesion, yo, { valor: 'AB' }),
    ).toThrow(/serie válido/);
    expect(() =>
      svc.registrarLectura(s.id_sesion, yo, {
        campo: 'mac',
        valor: '001122AABBCC',
      }),
    ).toThrow(/no tiene campo MAC/);
    expect(() =>
      svc.registrarLectura(s.id_sesion, otro, { valor: 'ABCD-1' }),
    ).toThrow(/otra cuenta/);
    svc.cerrar(s.id_sesion, yo);
    expect(() => svc.lecturas(s.id_sesion, yo)).toThrow(/terminó/);
  });
});
