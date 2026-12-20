-- Valor unitario (pesos, opcional) de los ítems de las órdenes de ingreso.
-- En la BD global las migraciones del backend están omitidas (OMITIR_MIGRACIONES=true):
-- el administrador de la base debe ejecutar esto ANTES de actualizar el backend de G1.
-- Si falta la columna, las órdenes de ingreso responden error. Se puede repetir.
ALTER TABLE orden_ingreso_detalle
  ADD COLUMN IF NOT EXISTS valor_unitario integer CHECK (valor_unitario >= 0);
