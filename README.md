# KDS Cabada Restaurant

## ¿Qué problema resuelve?

Cuando salón y cocina tienen pedidos en distintos estados, es fácil perder de vista qué falta preparar o qué porción ya llegó a la mesa. Cabada reúne el estado de las comandas en una sola vista compartida, desde el pedido hasta la entrega o el retiro.

## ¿Qué hace?

| Vista | Función |
| --- | --- |
| **Salón** | Toma comandas con indicaciones, consulta el estado de las mesas y registra entregas por porción. |
| **Cocina** | Ordena la cola por llegada, avisa cuando entra una comanda y permite marcar o corregir porciones listas. |
| **Administración** | Gestiona mesas, categorías y disponibilidad del menú, y atiende pedidos para llevar. |

## ¿Cuál fue mi participación?

Fue un proyecto independiente. Conversé con el dueño, le mostré una primera demo para recoger su interés y convertí lo que hablamos en historias de usuario con criterios de aceptación. Organicé esas historias en sprints e iteré con Codex: definía lo que debía cumplir, revisaba lo que devolvía y probaba los flujos antes de avanzar.

Rediseñé la interfaz con ayuda de Stitch cuando vi que la primera versión no facilitaba el uso. El dueño probó la siguiente versión brevemente; a partir de esa prueba hice ajustes e incorporé una vista de ventas en la versión que le mostré. Esa vista no está en el código de la rama principal que documenta este README.

## ¿Con qué se construyó?

**React y Vite** para las pantallas; **Supabase Auth, PostgreSQL y Realtime** para perfiles, permisos y actualización entre dispositivos; **Vercel** para el despliegue. Las operaciones sobre la base evitan crear comandas duplicadas si se reintenta el envío y guardan un historial de las correcciones por porción.

Usé IA para explorar requisitos, diseñar pantallas e implementar y configurar la aplicación. Los criterios de aceptación y la revisión de los resultados fueron parte de mi trabajo en cada sprint.

## ¿Cómo se ve?

Capturas de la interfaz de esta rama, con mesas, platos y comandas ficticios en un entorno aislado.

| Mesas | Entrega por porción |
| --- | --- |
| ![Vista móvil con mesas libres, ocupadas y por servir](capturas/mesas.png) | ![Detalle de la mesa con indicaciones y una porción disponible para entregar](capturas/entrega-por-porcion.png) |

![Cola de cocina con una comanda en preparación y otra pendiente](capturas/cocina.png)

## ¿Cómo se prueba?

La vista alojada requiere una cuenta de trabajo. Para probar el flujo sin tocar datos del restaurante, usa un proyecto **de prueba** en Supabase:

1. Aplica [el SQL inicial](supabase/sprint1.sql) y las [migraciones](supabase/migrations) en orden de nombre.
2. Crea cuentas en Supabase Auth y vincula sus UUID en `public.profiles` con los roles `waiter`, `kitchen` y `admin`.
3. Copia [`.env.example`](.env.example) a `.env.local` y configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`. Usa una clave publicable, no una clave de servicio.

```sh
npm ci
npm run dev
```

Abre la URL que indica Vite. Envía una comanda desde salón, marca una porción lista desde cocina y regístrala como entregada desde salón. `npm run build` comprueba la compilación.

## ¿En qué estado está?

**Prototipo funcional, con piloto pendiente.** El dueño vio el sistema y lo probó brevemente. Aún falta probarlo durante un servicio real; no se presentan métricas de adopción ni de tiempos de atención.

## ¿Qué mejoraría?

- Hacer un piloto corto con meseros y cocina. Medir cuánto tarda registrar y entregar una comanda, y anotar dónde se producen dudas o errores.
- Probar en los Android del restaurante qué sucede con el aviso sonoro y las comandas pendientes cuando la Wi-Fi se corta y vuelve.
- Revisar el resumen de ventas con el dueño: comprobar que los totales cuadren con el cierre y que las anulaciones o correcciones queden claras.
