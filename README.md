# Nina KDS

Sistema de comandas para coordinar salón y cocina en Cabada Restaurant. El equipo puede ver qué se pidió, qué sigue en preparación y qué está listo para entregar o retirar, sin tener que ir a preguntar a la otra estación.

Es un **proyecto independiente**. El dueño vio una primera demo y probó brevemente una versión posterior. Falta un piloto durante un servicio real.

## Una comanda, del pedido al cierre

- **Salón** registra pedidos con indicaciones, consulta las mesas, despacha comandas completas y puede consultar y cerrar la cuenta.
- **Cocina** ve la cola por llegada, recibe avisos de pedidos nuevos y marca las comandas listas para despacho.
- **Administración** configura mesas, carta y existencias, gestiona pedidos para llevar y consulta ventas.

Capturas de la interfaz rediseñada, con datos ficticios en un entorno aislado.

| Mesas y salón | Cola de cocina |
| --- | --- |
| ![Estado de las mesas y acceso a cada cuenta](capturas/mesas.png) | ![Cola de comandas pendientes, en preparación y listas](capturas/cocina.png) |

<details>
<summary>Ver el resumen de ventas</summary>

![Panel de ventas con dos cobros ficticios y cifras de preparación](capturas/ventas.png)

</details>

## Cómo lo desarrollé

Conversé con el dueño y le mostré una primera demo para confirmar que el flujo respondía a una necesidad del restaurante. Convertí lo conversado en historias de usuario con criterios de aceptación, las organicé en sprints y trabajé con Codex. En cada entrega revisaba el código y probaba el flujo antes de pasar al siguiente sprint.

Al probar la primera interfaz vi que no facilitaba el uso y la rediseñé con ayuda de Stitch. Después de la prueba breve con el dueño hice ajustes y añadí la vista de ventas. Usé IA también para explorar requisitos y trabajar la configuración; el alcance y la validación de lo entregado quedaron a mi cargo.

La interfaz usa **React y Vite**. **Supabase Auth** identifica al personal, **PostgreSQL** aplica permisos y reglas de negocio, y **Supabase Realtime** actualiza las pantallas. Los reintentos reutilizan un identificador para evitar comandas duplicadas. La aplicación se sirve mediante **Vercel**.

## Probar en local

La rama principal (`main`) contiene la versión de las capturas. Ejecuta estos pasos desde la raíz del repositorio.

Usa un proyecto de Supabase **de prueba**:

1. Aplica `supabase/sprint1.sql` y los archivos de `supabase/migrations` en orden de nombre.
2. Crea cuentas de prueba en Supabase Auth y vincula sus UUID en `public.profiles` con los roles `waiter`, `kitchen` y `admin`.
3. Copia `.env.example` a `.env.local` y configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con la URL y la clave publicable de prueba, no con una clave privilegiada.

```sh
npm ci
npm run dev
```

Abre la URL de Vite. Toma una comanda desde Salón, márcala lista en Cocina y confirma la entrega desde Salón. `npm test` ejecuta las pruebas unitarias y de integración con PostgreSQL en memoria. Para probar la interfaz con un backend simulado, instala Chromium con `npx playwright install chromium` y ejecuta `npm run test:ui`. En Windows, las pruebas de interfaz usan Microsoft Edge.

El despliegue automático de `main` a Vercel está pausado para conservar la versión publicada hasta verificar que su base de datos tiene las migraciones que requiere el rediseño.

## Próximos pasos

1. Hacer un piloto corto con el personal para medir el tiempo entre pedido y entrega y detectar puntos de confusión.
2. Probar en los Android del restaurante la recuperación tras cortes de Wi-Fi y el aviso sonoro de cocina.
3. Contrastar el resumen de ventas con el cierre real y comprobar cómo aparecen las anulaciones y correcciones.
