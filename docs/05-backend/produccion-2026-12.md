# Producción 2026-12: reportes de gestión, escaneo enlazado y solicitudes de desarrollo

## Reportes de gestión (`/api/reportes/gestion/:tipo`, ADMIN y ADMIN_BODEGA)

`ReportesGestionService` (`src/reportes/reportes-gestion.service.ts`). Cada tipo tiene además `/excel` y `/pdf`.

| Tipo | Qué muestra | Fuente |
|---|---|---|
| `compras` | Gasto por año y mes, por proveedor y tipo, comparado con el año anterior | `orden_ingreso_recepcion` (una fila por recepción, con el valor unitario de la orden) |
| `terreno` | Por técnico y tipo: enviado, instalado/usado, devuelto, en poder, bajas y % de uso | `salida_detalle`, historial de estados ("Instalado en cliente") y `integracion_cierre.materiales_aplicados` para consumibles |
| `bajas` | Equipos dados de baja en el período con su valor de compra | historial `estado_nuevo = 'Dado de baja'` + `unidad_equipo.valor_unitario` |
| `consumo-valorizado` | Consumibles usados en cierres de OT por costo promedio ponderado | cierres de Terreno + `orden_ingreso_recepcion` |

"Usado" = instalado en cliente según el cierre de OT de Terreno. Las órdenes sin valor unitario cuentan
en cantidades y aparecen como "sin valor informado".

Al recibir una orden de ingreso:
- se inserta una fila en `orden_ingreso_recepcion` con el `valor_unitario` del ítem;
- las unidades heredan `valor_unitario` e `id_orden_ingreso`;
- los consumibles suman a `stock_consumible` de la bodega de destino (antes no sumaban).

## Escaneo celular → escritorio (`/api/escaneo/sesiones`, ADMIN y ADMIN_BODEGA)

Al abrir "Registrar ítem" (Unidades) o "Registrar recepción" (Órdenes de ingreso) en el escritorio, el
frontend abre una sesión (`POST`), consulta las lecturas nuevas cada 1,5 s (`GET :id/lecturas?desde=n`) y la
cierra al cerrar el formulario (`DELETE :id`). En el celular, `/escanear` busca la sesión más reciente de la
misma cuenta (`GET activa`) y envía cada código (`POST :id/lecturas`).

- Sesiones en memoria del proceso (una sola instancia del backend), vencen tras 10 minutos sin actividad.
- El backend normaliza la MAC (cualquier separador → `AA:BB:CC:DD:EE:FF`) y valida la serie con el
  mismo patrón de CU-28 (`[A-Z0-9-]{4,30}`, quita prefijos `S/N:`).
- Sin formulario abierto, `/escanear` busca el equipo por serie o MAC y abre su ficha.

## Solicitudes de desarrollo (`/api/solicitudes-desarrollo`, todos los perfiles)

Los usuarios reportan errores, cambios de reglas de negocio o nuevas funcionalidades. Cada solicitud se
crea como historia en Shortcut (epic "Solicitudes Inventario", team Inventario, etiqueta
`reportado-por-cliente` e `isp:*`). Todos los usuarios de la empresa ven todas las solicitudes con su autor.

- Estados: Backlog → Recibida, To Do → Planificada, In Progress → En desarrollo, In Review → En revisión,
  Done → Resuelta, archivada → Cerrada sin cambios. Si Shortcut no responde: "Pendiente de envío"
  (se reintenta sola cada 15 minutos o con "Reintentar ahora").
- Comentarios: los del usuario se publican en la historia; del equipo solo se muestran los que empiezan
  con `[cliente]`.
- Sincronización: webhook `POST /api/solicitudes-desarrollo/webhook/shortcut?token=SHORTCUT_WEBHOOK_TOKEN`,
  revisión cada 15 minutos y al abrir una solicitud (si pasó más de un minuto).
- Los cambios de estado y respuestas nuevas generan un aviso en la campana (tabla `notificacion`).
- El token (`SHORTCUT_API_TOKEN`) vive solo en el backend.
- Contacto directo: `SOLICITUDES_WHATSAPP` (número con código de país) se entrega en `GET opciones` como
  `contacto_whatsapp`; el frontend muestra el botón "Escribir por WhatsApp" en la lista, el formulario y el
  detalle. Vacío = sin botón. El número no se guarda en el repositorio.

BD global: `codigo/database/global/produccion-2026-12.sql`.
