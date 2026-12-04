# KDS Cabada Restaurant

Sistema de pantallas para coordinar pedidos entre salón y cocina. El mesero envía una comanda desde la mesa, cocina marca las porciones listas y servicio registra la entrega. Los pedidos para llevar se gestionan en una vista de retiros.

## Qué se construyó

| Vista | Función |
| --- | --- |
| Salón | Crear comandas con notas, consultar el estado de cada mesa y registrar entregas parciales. |
| Cocina | Organizar la cola de preparación, marcar porciones listas y recibir un aviso sonoro cuando entra un pedido. |
| Administración | Gestionar mesas y categorías del menú, marcar platos como agotados y atender pedidos para llevar. |

## Cómo funciona

- **Interfaz:** React y Vite separan las vistas de salón, cocina y administración. [El punto de entrada](src/main.jsx) carga la vista correspondiente al perfil autenticado.
- **Datos y permisos:** Supabase Auth identifica al personal. PostgreSQL conserva comandas, platos y porciones; las políticas de acceso por fila y las funciones SQL limitan qué puede consultar o modificar cada rol.
- **Actualización entre pantallas:** [La cola](src/useServiceOrders.js) escucha cambios de comandas e ítems mediante Supabase Realtime y vuelve a consultar su estado. La pantalla de cocina puede avisar de nuevos pedidos sin volver a sonar por los que ya estaban en pantalla.
- **Consistencia:** Los reintentos reutilizan un identificador para evitar comandas duplicadas. Las entregas y correcciones se registran por porción; las correcciones dejan un historial en la base de datos.

## Ejecutar en local

Requiere Node.js y un proyecto **de prueba** de Supabase. En una base nueva, aplica primero [el esquema inicial](supabase/sprint1.sql) y luego los archivos de [migraciones](supabase/migrations) en orden de nombre. Crea cuentas de prueba en Supabase Auth y vincula sus UUID en `public.profiles` con los roles `waiter`, `kitchen` y `admin`.

Copia [`.env.example`](.env.example) a `.env.local` y configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`. Usa solo una clave publicable en el navegador.

```sh
npm ci
npm run dev
```

Abre la URL que indica Vite. Para comprobar el flujo con cuentas de prueba, envía una comanda desde salón, marca una porción lista desde cocina y regístrala como entregada desde salón. `npm run build` genera la compilación en `dist/`.
