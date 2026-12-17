import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ItemOrdenIngresoDto } from './dto/create-orden-ingreso.dto';

const errores = (valor_unitario?: unknown) =>
  validateSync(
    plainToInstance(ItemOrdenIngresoDto, {
      id_tipo_equipo: 1,
      cantidad_esperada: 2,
      garantia_dias: 365,
      valor_unitario,
    }),
  );

describe('Orden de ingreso · valor unitario', () => {
  it('es opcional', () => {
    expect(errores()).toHaveLength(0);
    expect(errores(null)).toHaveLength(0);
  });

  it('acepta pesos enteros', () => {
    expect(errores(25990)).toHaveLength(0);
    expect(errores(0)).toHaveLength(0);
  });

  it('rechaza negativos, decimales y texto', () => {
    expect(errores(-1)).toHaveLength(1);
    expect(errores(10.5)).toHaveLength(1);
    expect(errores('25990')).toHaveLength(1);
  });
});
