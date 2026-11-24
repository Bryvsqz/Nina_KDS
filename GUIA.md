# Nina KDS

## Comandas completas y cobro de mesa

### Preparar el primer servicio

1. Para una base nueva, aplica `supabase/sprint1.sql` y todos los archivos de `supabase/migrations/` en orden de nombre. Para una base existente, aplica las migraciones que falten. Antes de `20261123000000_comandas_completas.sql`, termina con la versión anterior cualquier comanda o visita de prueba y deja las mesas libres. El script conserva el catálogo, las cuentas cerradas y el historial. Si detecta actividad pendiente, detiene la migración.
2. Aplica `20261125000000_nina_stock_ventas.sql` antes de publicar este frontend y actualiza las pestañas de los dispositivos. En **Administrar mesas**, configura los nombres y, si corresponde, zona y capacidad. En **Carta y Stock**, completa los precios finales en soles de los productos disponibles. Usa `0.00` para cortesías.
3. La migración 20261124000000_nina_servicio_admin.sql habilita las cuentas de mesa automáticamente. Configura un precio para cada producto que quieras ofrecer en salón.
4. Ensaya el flujo con una base de pruebas y cuentas de mesero, cocina y administración antes de abrir el primer servicio.

### Operar el sistema

- **Tomar pedidos.** En **Nueva comanda**, elige **Mesa** o **Para llevar**. Para llevar requiere una referencia. Usa **Nota de la comanda** para indicaciones. Para empacar algo pedido desde el salón, añade la instrucción a la comanda o envía una comanda aparte para la misma mesa. Ambas se cargan a la cuenta de la mesa.
- **Preparar y despachar.** Cocina inicia la preparación y marca lista toda la comanda. **Demorada** aparece desde los 30 minutos mientras esté pendiente o en preparación. El reloj se detiene al entregar o cancelar. El filtro de Despacho permite ver solo una mesa o los pedidos para llevar.
- **Corregir.** Cocina y administración pueden devolver una comanda lista a preparación antes de entregarla. El mesero o el administrador puede corregir una entrega de mesa desde **Entregas** mientras la cuenta siga abierta. Tras la corrección, la comanda vuelve a **Lista** y la cuenta queda bloqueada hasta completar la entrega.
- **Cobrar y liberar.** Abre **Cuenta** desde la tarjeta de mesa o su despacho. El mesero o el administrador confirma el importe con **Cobrar y liberar**. Para un total de cero, usa **Cerrar sin cobro**. La misma operación registra el pago, cierra la visita y devuelve la mesa a **Libre**. El siguiente pedido abre una visita nueva.
- **Cobrar retiros.** Pulsa **Registrar pago** antes o después de **Confirmar retiro**. Los retiros entregados y pendientes de pago aparecen en **Por cobrar**. Tras registrar el pago, la comanda queda bloqueada para cancelación.
- **Gestionar stock.** En **Carta y Stock**, registra la cantidad disponible y el motivo del ajuste. Deja la cantidad vacía para operar sin control de stock. Cada envío confirmado descuenta las unidades y una cancelación las devuelve si cocina todavía no empezó a preparar.
- **Consultar ventas.** Desde **Ajustes → Ventas**, administración consulta el día o rango por fecha de pago en Lima. El reporte incluye cobros, productos y el tiempo hasta que las comandas quedaron listas por primera vez.
- **Recuperar conexión.** La app relee el estado antes de permitir repetir una acción cuyo resultado fue incierto. Si un pedido se preparó para una visita que ya se cerró, conserva los platos y pide seleccionar la mesa de nuevo.

### Verificar

1. Ejecuta `npm test`, `npm run build` y `npm run test:ui`. Las pruebas de navegador usan respuestas simuladas de Supabase. En Windows usan Edge. En otros sistemas instala Chromium con `npx playwright install chromium`.
2. En Supabase de prueba, abre dos sesiones de mesero y una de cocina. Envía dos comandas a la misma mesa, entrega la primera y comprueba que la segunda sigue pendiente. Intenta completar la misma entrega y el mismo cobro desde ambos dispositivos. Comprueba que cada acción queda registrada una sola vez.
3. En una mesa atendida, enfrenta **Cobrar y liberar** con el envío de otra comanda o con **Corregir entrega**. Si entra primero el pedido o la corrección, el cobro exige actualizar la cuenta o terminar el servicio. Si entra primero el cobro, un borrador anterior exige elegir mesa de nuevo y una corrección anterior se rechaza.
4. Prueba un retiro cobrado antes de entregarlo y otro cobrado desde **Por cobrar**. En dos sesiones, intenta comprar la última unidad y registrar el mismo pago. Comprueba el ajuste al cancelar antes de preparar, la nota al recargar y el rango de Ventas al cambiar de día en Lima.
5. Repite en celular y tablet y simula una pérdida de conexión durante el envío y el cobro. Registra latencia de refresco y reconexión y ensaya una restauración de respaldo del proyecto de prueba antes de usarlo en servicio.

## Migraciones anteriores

Los apartados siguientes documentan el comportamiento de las versiones previas. Para operar la versión actual, usa el flujo de comandas completas.

## Categorías del menú y vista de mesas

Antes de publicar este frontend, aplica `supabase/migrations/20261113233000_categorias_menu.sql` en el SQL Editor del mismo proyecto de Supabase, después de las migraciones anteriores. Los productos existentes quedan en **Platos**. El cambio conserva la función anterior de guardado para las pestañas que todavía tengan la versión previa abierta.

1. Como administrador, entra en **Editar menú** y agrega un producto en cada categoría: **Platos**, **Bebidas**, **Agregados** y **Especiales**. Cambia la categoría de uno ya registrado, guarda y recarga para comprobar que se conservó.
2. Como mesero, abre **Nueva comanda** y **Nuevo pedido para llevar**. Cambia entre las cuatro categorías y comprueba que cada producto aparece donde corresponde y se puede agregar al pedido.
3. En un celular, comprueba que **Mesas** muestra dos columnas y que cada botón se puede tocar con facilidad. En PC, comprueba que se distribuyen en varias columnas. En cocina, activa el aviso sonoro y pulsa **Probar timbre** para ajustar el volumen del dispositivo; luego envía una comanda nueva y comprueba que suena el mismo timbre.

## Correcciones de usabilidad y porciones

Antes de publicar esta versión, aplica `supabase/migrations/20261113230000_correcciones_ux_porciones.sql` en el SQL Editor del proyecto, después de la migración del sprint 6. La app consulta `completed_at` y llama a las funciones de corrección de porciones; publicar el frontend antes de migrar la base dejaría las colas sin cargar. Conserva las comandas existentes.

1. En una base de prueba, inicia sesión como cocina, mesero y administrador en sesiones separadas. Cocina inicia una comanda, marca una porción lista y pulsa **Deshacer**. Comprueba que el conteo vuelve al valor anterior. Marca de nuevo todas las porciones listas: la comanda debe quedar visible en **Listas para entrega o retiro** y permitir corregir una porción aún no entregada.
2. Como mesero, entrega una porción y pulsa **Deshacer**. Después entrega la última porción y comprueba **Entregas recientes**. Corrige una entrega y confirma que la comanda vuelve a **Servicio**. Si la mesa ya fue liberada, la corrección final queda bloqueada con una explicación. Ocupa de nuevo esa mesa y confirma que la comanda anterior sigue bloqueada.
3. Comprueba que el registro `kds_private.portion_events` contiene el usuario, la comanda, el plato, el conteo anterior y el nuevo para cada marca, entrega y corrección. Intenta las RPC de corrección con roles no autorizados: deben devolver acceso denegado. Con dos sesiones, intenta corregir un conteo que ya cambió: no debe sobrescribir el cambio más reciente.
4. En el celular del mesero, agrega un plato, recarga y comprueba que el borrador se recupera. Intenta enviar sin mesa: el error debe aparecer junto al selector y llevar el foco allí. Comprueba el historial del navegador entre **Mesas**, **Nueva comanda** y una mesa abierta.
5. En administración, modifica un nombre de plato sin guardarlo, cambia de vista y regresa: la edición debe seguir visible. Recarga con ese cambio pendiente y comprueba que el navegador advierte antes de perderlo. Verifica también los nombres accesibles de cada fila del menú.

El historial de correcciones es interno y no concede permisos de escritura directa sobre las tablas. Las entregas completadas se muestran durante diez minutos para permitir su corrección mientras la mesa siga ocupada y no se haya liberado desde esa entrega.

## Sprint 6: menú, aviso de cocina y entregas anteriores

Antes de publicar este código, aplica una sola vez `supabase/migrations/20261113000000_sprint6_menu_y_entregas.sql` en el **SQL Editor** del proyecto de Supabase que usa la app. El script mantiene las comandas y el catálogo existentes.

1. Con la cuenta de administrador, abre **Mesas** para consultar estados y comandas. En **Editar menú**, agrega un plato, cambia su nombre y marca otro como agotado. Comprueba que el mesero ya no puede elegir el agotado y que una comanda anterior conserva el nombre original del plato.
2. Con la cuenta de cocina, activa **Aviso sonoro**. Envía una comanda nueva desde otro dispositivo y comprueba que suena una vez y aparece en la cola. Silencia el aviso y repite el envío: la nueva tarjeta aparece sin sonido. Recarga con comandas ya visibles para comprobar que no suenan otra vez.
3. Con una cuenta de mesero distinta de la que creó una comanda de mesa, marca una porción lista en cocina y comprueba que aparece **Entregar 1 porción**. Entrega una porción, recarga y confirma que el conteo se conserva. Repite con una comanda anterior que no tenga `submitted_by`. No se debe permitir entregar porciones que todavía no están listas.
4. Verifica con una cuenta de cocina y otra de mesero que no puedan editar el menú. El administrador consulta la pantalla **Mesas** sin acciones de entrega o liberación.

El cambio de entregas permite que cualquier mesero atienda una comanda activa de mesa, aunque la haya enviado otra persona. La cancelación sigue reservada a quien creó la comanda.

## Ensayar los sprints 4 y 5 antes del piloto

1. En una base de prueba con el sprint 3 aplicado, ejecuta `supabase/migrations/20261108223020_sprints4_y_5_salon_y_retiro.sql` antes de abrir la app de estos sprints. Para una base nueva, aplica primero `supabase/sprint1.sql` y las migraciones en orden. Usa cuentas de prueba de administración, cocina y mesero en sesiones separadas.
2. Como administrador, abre **Administrar mesas** y crea una mesa de prueba. Ábrela desde **Mesas** en otro celular y comprueba que aparece por número. Crea también las mesas 2 y 10 para comprobar que se muestran en ese orden.
3. Como mesero, abre la mesa desde **Mesas** y envía dos comandas. Comprueba **Ocupada** al confirmar la primera y **Por servir** cuando cocina prepara una porción. Intenta liberar la mesa con una entrega pendiente. Entrega las porciones de una comanda y cancela la otra antes de que quede lista. Comprueba que la mesa sigue ocupada hasta pulsar **Liberar mesa**. El administrador puede retirarla desde **Administrar mesas** una vez libre.
4. Desde el celular del administrador con datos móviles, abre **Nuevo para llevar** y registra un pedido de prueba recibido por WhatsApp con un alias y una indicación por plato. Cocina debe distinguir el tipo y el alias en la cola. En **Retiros** del administrador y **Para llevar** del mesero, comprueba que solo se puede confirmar el retiro cuando el pedido está listo. Repite la prueba con la otra cuenta y comprueba que el pedido sale de retiros y que las mesas conservan sus estados.
5. Repite el ensayo en los Android que se usarán en el piloto con el mesero, dos ayudantes de cocina y el administrador. Comprueba el texto y el color de los tres estados, que cada número abre la mesa esperada y que el equipo pueda retomar el servicio después de un corte de conexión.

Al migrar, las mesas con comandas activas pasan a ocupadas. Verifica la lista de mesas antes del primer servicio. Los meseros pueden consultar las comandas activas para coordinarse, y cada mesero registra entregas por porción y cancela sus propias comandas. Retirar una mesa la oculta de la lista y conserva su historial. Crear otra con el mismo nombre reactiva su ficha.

## Revisar el sprint 3 en un entorno de prueba

1. En una base de prueba con el esquema del sprint 2, aplica `supabase/migrations/20261108194636_sprint3_servicio_por_tandas.sql`. Para una base nueva, ejecuta primero `supabase/sprint1.sql` y luego la migración del sprint 2. Apunta las variables de Vite al entorno de prueba antes de iniciar la app.
2. Usa tres sesiones separadas y cuentas de prueba de Supabase Auth con sus perfiles `waiter`, `kitchen` y `admin`. El administrador de la app consulta la cola y marca porciones listas. Cocina inicia la preparación. El mesero registra entregas y cancela sus propias comandas.
3. Envía una comanda con dos porciones en una línea y otra línea del mismo plato con indicaciones distintas. Desde cocina, inicia la preparación. Desde administración, marca una porción lista. En **Servicio** del mesero, confirma su entrega. Marca las porciones restantes y verifica que la comanda pasa a **Lista** y sale de cocina. En servicio, confirma la última entrega y recarga para comprobar que la comanda ya no está activa.
4. Prueba el último toque de cocina y administración sobre la misma porción. Debe contarse una sola vez. En otras dos comandas, cancela una desde **Pendiente** y otra desde **En preparación** después de una entrega. Cocina debe mostrar el aviso de cancelación y las porciones entregadas deben quedar guardadas. Prueba el cierre de sesión en las tres cuentas.

Las comandas anteriores con estado **Lista** conservan toda su preparación. El esquema anterior carecía de datos de entrega. Las comandas antiguas sin mesero asociado siguen visibles para cocina mientras están activas y requieren identificar a su mesero para gestionarlas desde **Servicio**.

## Publicar el sprint 2 en el proyecto existente

### 1. Aplicar la migración en Supabase

1. Entra al panel de Supabase y abre el proyecto que ya usa Cabada. Si tienes varios proyectos, comprueba que la URL del proyecto coincide con `VITE_SUPABASE_URL` en Vercel.
2. En el menú lateral, abre **SQL Editor → New query**. Copia el contenido completo de `supabase/migrations/20261108000000_sprint2.sql` y pégalo en esa consulta. Pulsa **Run** una sola vez y espera el resultado exitoso.
3. La migración se ejecuta en una transacción y conserva usuarios, catálogo y comandas existentes. Si el editor muestra un error, revisa el mensaje antes de publicar la app. Para este proyecto basta con la migración del sprint 2. `supabase/sprint1.sql` se reserva para instalaciones nuevas.

### 2. Publicar el código en Vercel

1. Después de aplicar la migración, sube a GitHub los archivos del sprint 2 e intégralos en `main`. Si puedes publicar directamente desde `main`, abre PowerShell en la carpeta del proyecto y ejecuta estos comandos. `git status` muestra la rama actual y los archivos que ya están preparados para un commit. Si `main` requiere revisión, sube los cambios en una rama de trabajo, abre un pull request hacia `main` y fusiónalo cuando esté revisado.

   ```powershell
   git status --short --branch
   git add -- GUIA.md src/main.jsx src/Kitchen.jsx src/Waiter.jsx src/style.css supabase/migrations/20261108000000_sprint2.sql
   git commit -m "Implementar sprint 2 del KDS" -- GUIA.md src/main.jsx src/Kitchen.jsx src/Waiter.jsx src/style.css supabase/migrations/20261108000000_sprint2.sql
   git push origin main
   ```

2. Abre tu proyecto en **Vercel → Deployments**. La conexión a GitHub inicia el despliegue de producción al actualizar `main`. Comprueba que corresponde al commit nuevo y espera el estado **Ready**.
3. Abre la URL de producción y recarga la página en ambos dispositivos. Si necesitas revisar la configuración, en **Settings → Environment Variables** comprueba `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` en **Production**. Se usan los valores existentes del proyecto.

### 3. Mantener el catálogo

En Supabase, una persona con acceso al proyecto abre **Table Editor → public → dishes**. Esta tarea se realiza con la cuenta del panel de Supabase.

- **Cargar un plato.** Usa **Insert → Insert row**, deja que Supabase genere `id`, escribe el nombre en `name`, marca `available` como `true` y guarda.
- **Renombrar.** Edita `name` en la fila del plato y guarda. Las comandas anteriores siguen mostrando el nombre registrado al enviarlas.
- **Desactivar o reactivar.** Cambia `available` a `false` o `true` y guarda. Conserva la fila para mantener su referencia en comandas anteriores. La vista del mesero actualiza el catálogo periódicamente y el servidor valida la disponibilidad al recibir cada envío.

### 4. Validar el sprint 2

Prueba con las cuentas existentes de mesero y cocina en dos dispositivos o sesiones de navegador separadas. Identifica las comandas de prueba por su ID.

1. **Catálogo e indicaciones.** Agrega un plato de prueba, arma una comanda con dos líneas del mismo plato y deja una sin nota. En cocina revisa ambas cantidades y la nota. Renombra el plato y desactívalo desde Supabase. Verifica que la comanda conserva el nombre enviado y el plato desaparece del catálogo del mesero.
2. **Preparación.** En cocina pulsa **Iniciar preparación** y recarga. La tarjeta debe seguir visible como **En preparación**. El administrador puede consultar la cola con su cuenta. La acción de inicio está asignada a cocina.
3. **Envíos sin confirmación.** Prueba un doble toque y confirma que aparece una sola comanda. En otra comanda, desactiva la conexión del mesero antes de enviar. Comprueba que el intento conserva mesa, platos y notas. Al volver la red, cuando la app ofrezca **Reintentar envío**, úsalo y verifica que cocina recibe una sola comanda. Para probar una respuesta perdida después del guardado, usa un entorno de prueba que permita bloquear la respuesta después de que la base guarde el pedido. Al reconectar, la app debe confirmar el ID existente.
4. **Cola tras un corte.** Con la cola abierta, corta la conexión de cocina y comprueba el aviso de datos desactualizados. Envía otra comanda desde el mesero. En un proyecto de pruebas, marca una comanda de prueba como `Lista` en el campo `status` de `orders` del Table Editor. Al reconectar, comprueba que aparece la nueva y sale la lista. Envía otra para comprobar que siguen llegando sin recargar. Repite el corte con Wi-Fi y datos móviles en el celular de cocina.

El intento de envío se guarda en el navegador del mesero. Usa el mismo navegador y la misma cuenta para verificar el resultado al volver. Si la operación sigue en papel durante el corte, verifica los envíos dudosos al reconectar antes de repetirlos.

Fuentes oficiales de consulta. [Tablas y SQL Editor de Supabase](https://supabase.com/docs/guides/database/tables) · [Despliegues desde Git en Vercel](https://vercel.com/docs/git) · [Panel de despliegues de Vercel](https://vercel.com/docs/deployments/managing-deployments)

## Configurar Nina KDS desde cero

Estas instrucciones preparan el esquema inicial con datos ficticios. Necesitarás una cuenta en Supabase, una cuenta en Vercel y un repositorio Git accesible desde Vercel.

### 1. Crear el proyecto en Supabase

1. Entra a https://supabase.com/dashboard y crea una organización si se solicita.
2. Crea un proyecto nuevo. Elige un nombre, una contraseña para la base de datos y una región cercana a tus usuarios. Guarda la contraseña en un gestor seguro y espera a que termine la creación.
   En Security, activa **Enable Data API**, desactiva **Automatically expose new tables** y activa **Enable automatic RLS**. El script concede acceso explícito a las tablas necesarias.
3. Abre **SQL Editor**, crea una consulta nueva, pega todo el contenido de `supabase/sprint1.sql` y pulsa **Run**. Úsalo una sola vez en un proyecto nuevo. El script crea las tablas, reglas de acceso, función de envío y datos ficticios, y activa los cambios de `orders` en Realtime.
   En consultas separadas, ejecuta todos los archivos de `supabase/migrations/` en orden de nombre antes de usar el código actual.
4. Abre **Authentication → Users** y crea tres usuarios con contraseña para mesero, cocina y administración. Marca el correo como confirmado si el formulario ofrece esa opción. Anota sus correos y contraseñas.
5. En SQL Editor ejecuta la siguiente consulta reemplazando los tres correos por los que creaste. Conserva las comillas simples. El resultado debe mostrar tres filas.

```sql
insert into public.profiles (id, role)
select id, case email
  when 'mesero@ejemplo.com' then 'waiter'
  when 'cocina@ejemplo.com' then 'kitchen'
  when 'admin@ejemplo.com' then 'admin'
end
from auth.users
where email in ('mesero@ejemplo.com', 'cocina@ejemplo.com', 'admin@ejemplo.com')
returning id, role;
```

6. Abre el botón **Connect** del proyecto o **Project Settings → API** y copia la **Project URL** y la clave **publishable**. La clave `anon` heredada también funciona. Nunca coloques la clave `secret` o `service_role` en React o Vercel como variable `VITE_`.

### 2. Ejecutar en tu computadora

Instala Node.js si aún no lo tienes. Abre PowerShell en la carpeta del proyecto y ejecuta:

```powershell
Copy-Item .env.example .env.local
```

Abre `.env.local` en un editor y reemplaza los valores por la URL y la clave publicable copiadas. Después ejecuta:

```powershell
npm install
npm run dev
```

Abre la dirección local que muestra Vite. Inicia sesión con la cuenta de mesero y, en otra ventana privada o dispositivo, con la de cocina. Si pruebas desde otro celular en la misma red, usa la dirección de red que muestra Vite y permite el acceso en el firewall cuando corresponda.

### 3. Publicar en Vercel

1. Sube los archivos de este proyecto a un repositorio Git, por ejemplo en GitHub. El archivo `.env.local` está excluido por `.gitignore`. Mantén allí las credenciales locales.
2. Entra a https://vercel.com, crea tu cuenta y conecta el proveedor donde alojaste el repositorio.
3. Selecciona **Add New → Project**, importa el repositorio y elige la carpeta raíz del proyecto. Vercel debe detectar Vite. La compilación usa `npm run build` y publica `dist`.
4. En **Environment Variables**, agrega `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con los valores de Supabase. Selecciona los entornos donde ejecutarás la aplicación.
5. Pulsa **Deploy**. Abre la URL que entrega Vercel desde ambos celulares. Si cambias variables después de publicar, genera un nuevo despliegue para incorporarlas.

### 4. Comprobar el flujo

1. Completa los precios en **Editar menú**. Como mesero, selecciona Mesa 4, agrega dos hamburguesas y revisa el resumen. Baja una cantidad hasta cero y vuelve a agregarla. Las mesas inactivas y platos agotados no deben aparecer.
2. Envía la comanda y comprueba que aparece su identificador. Recarga cocina y confirma que sigue allí. Envía otra comanda para la misma mesa y comprueba que tenga otro identificador.
3. Mantén cocina abierta y envía desde el otro celular. Con buena conexión, comprueba que llega en un máximo de cinco segundos y que se muestran mesa, hora, platos y cantidades. Envía varias comandas para comprobar el orden de llegada.
4. Prueba también una comanda incompleta y la cola vacía en un proyecto recién creado.

Referencias: https://supabase.com/docs/guides/getting-started/quickstarts/reactjs y https://vercel.com/docs/frameworks/frontend/vite
