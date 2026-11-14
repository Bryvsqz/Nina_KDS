# KDS Cabada

## Precios y cuentas de mesa

### Preparar y activar

1. Aplica `supabase/migrations/20261114020132_precios_y_cuentas_de_mesa.sql` en el SQL Editor del proyecto, después de las migraciones anteriores y **antes de publicar este frontend**. El script conserva los datos y deja las cuentas desactivadas. Los precios desconocidos permanecen vacíos; nunca se convierten en cero.
2. Publica el frontend. Como administrador, entra en **Editar menú** y asigna precios finales en soles a los productos de las cuatro categorías. Se admite `0.00` para cortesías y hasta dos decimales. Las ediciones muestran los cambios pendientes y conservan el aviso antes de cerrar la página. Los productos existentes pendientes aparecen como **Sin precio**.
3. Antes del siguiente turno, termina el servicio y libera todas las mesas. Actualiza las pestañas de los dispositivos que usarán la app. En **Editar menú**, pulsa **Activar cuentas de mesa**. El servidor exige mesas libres, ninguna comanda de mesa activa y precio en todos los productos disponibles. Los pedidos para llevar no impiden la activación. La activación es permanente en esta versión.
4. Una vez activadas, las pestañas antiguas no pueden enviar nuevas comandas de mesa ni liberar mesas sin identificar la visita: deben actualizarse. Los intentos ya confirmados siguen pudiendo recuperarse. Las funciones antiguas de menú conservan los precios existentes, pero no permiten ofrecer productos sin precio.

### Operar las cuentas

- **Abrir la mesa.** La primera comanda crea una visita y una cuenta. Las comandas de cualquier mesero se suman a esa cuenta. Cada línea conserva el nombre y precio vigentes al enviarse; el importe del borrador es estimado.
- **Consultar.** Al abrir una mesa, **Cuenta de la mesa** muestra todo el consumo de la visita, incluso comandas entregadas hace más de diez minutos. En una comanda cancelada solo se cobran las porciones entregadas. Una corrección de entrega anterior al pago puede volver a bloquear el cierre hasta terminar el servicio.
- **Cobrar.** Cuando no haya comandas pendientes, el mesero pulsa **Marcar como pagada** y confirma mesa e importe. Para un total de cero aparece **Cerrar sin cobro**. Se guardan importe, fecha y usuario. La cuenta pagada no admite modificaciones ni reversión en esta versión.
- **Limpiar.** Después del pago la mesa permanece **Pagada · por limpiar**. Solo después de limpiarla se pulsa **Liberar mesa**. No se puede liberar con cuentas abiertas o servicio pendiente.
- **Consumo adicional.** Si piden algo más después del pago, **Nuevo pedido para esta mesa** abre otra cuenta en la misma visita. Se muestran por separado el saldo nuevo y las cuentas pagadas. Se debe cerrar el saldo adicional antes de liberar.
- **Conexión.** Los dispositivos sincronizan periódicamente y mediante Realtime. Sin conexión se bloquean pago y liberación. Si se pierde la respuesta de un pago, revisa el estado que recupera la app: repetir el mismo pago no lo duplica. Si una mesa se liberó después de seleccionarla en un borrador pendiente, se conservan sus productos y se exige volver a elegir la mesa.

El administrador consulta las cuentas desde **Mesas** y edita precios desde **Editar menú**. El registro de pagos y la liberación corresponden al mesero. No se registran métodos de pago, pagos parciales, propinas, recargos ni comprobantes fiscales. Los pedidos para llevar mantienen su flujo de preparación y retiro, sin cuentas de mesa.

### Validar antes del primer turno

1. En una base de prueba, usa dos meseros, cocina y administrador en sesiones distintas. Envía varias comandas a una mesa desde ambos meseros y comprueba el total. Entrega una, espera más de diez minutos y verifica que sigue en la cuenta.
2. Cambia el precio de un producto y envía otra comanda: la anterior debe conservar el importe original. Cancela una comanda con una porción entregada y comprueba que solo esa porción permanezca en el total.
3. Intenta pagar antes de completar el servicio. Después termina las entregas y paga: debe seguir ocupada. Prueba un doble toque, una respuesta de pago perdida y una corrección de entrega tras el pago. No deben duplicar el registro ni modificar la cuenta cerrada.
4. Desde dos dispositivos, intenta enviar un pedido mientras el otro marca el pago. Si el pedido llegó primero, el pago debe exigir revisar la cuenta; si el pago llegó primero, el pedido debe abrir otra cuenta. Repite con cancelación y corrección de entrega simultáneas al pago.
5. Envía consumo adicional, págalo, limpia y libera. Inicia otra visita en la misma mesa y comprueba que no incluya los consumos anteriores. Reintenta una liberación anterior y un envío que quedó pendiente antes de liberar: ninguno debe afectar a los clientes nuevos.
6. En un celular, revisa detalle, subtotales, botones y ambos estados de la mesa. Desconecta la red, comprueba el bloqueo de pago y liberación y reconecta. Verifica también una cuenta completamente cancelada con cierre sin cobro, y que administrador y cocina no puedan registrar pagos.

Pruebas locales: `npm test` aplica todas las migraciones a PostgreSQL embebido (PGlite), configura roles y RLS y comprueba cálculo, permisos, reintentos y los dos órdenes posibles de pedido/pago. `npm run test:ui` verifica el flujo móvil en un navegador con respuestas de Supabase simuladas y sin acceso a producción; usa Edge en Windows y Chromium de Playwright en otros sistemas. En estos últimos, instala primero el navegador con `npx playwright install chromium`. Ejecuta también `npm run build`. Las pruebas embebidas no usan conexiones simultáneas independientes: los bloqueos deben comprobarse con las dos sesiones del ensayo anterior en Supabase antes del piloto.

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

## Configurar KDS desde cero

Estas instrucciones preparan el esquema inicial con datos ficticios. Necesitarás una cuenta en Supabase, una cuenta en Vercel y un repositorio Git accesible desde Vercel.

### 1. Crear el proyecto en Supabase

1. Entra a https://supabase.com/dashboard y crea una organización si se solicita.
2. Crea un proyecto nuevo. Elige un nombre, una contraseña para la base de datos y una región cercana a tus usuarios. Guarda la contraseña en un gestor seguro y espera a que termine la creación.
   En Security, activa **Enable Data API**, desactiva **Automatically expose new tables** y activa **Enable automatic RLS**. El script concede acceso explícito a las tablas necesarias.
3. Abre **SQL Editor**, crea una consulta nueva, pega todo el contenido de `supabase/sprint1.sql` y pulsa **Run**. Úsalo una sola vez en un proyecto nuevo. El script crea las tablas, reglas de acceso, función de envío y datos ficticios, y activa los cambios de `orders` en Realtime.
   En otra consulta ejecuta también `supabase/migrations/20261108000000_sprint2.sql` antes de usar el código actual.
4. Abre **Authentication → Users** y crea dos usuarios con contraseña, uno para mesero y otro para cocina. Marca el correo como confirmado si el formulario ofrece esa opción. Anota sus correos y contraseñas.
5. En SQL Editor ejecuta la siguiente consulta reemplazando los dos correos por los que creaste. Conserva las comillas simples. El resultado debe mostrar dos filas. Para una tercera cuenta puedes usar el rol `admin`, que en este sprint puede consultar la cola.

```sql
insert into public.profiles (id, role)
select id, case email
  when 'mesero@ejemplo.com' then 'waiter'
  when 'cocina@ejemplo.com' then 'kitchen'
end
from auth.users
where email in ('mesero@ejemplo.com', 'cocina@ejemplo.com')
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

### 4. Comprobar la demo

1. Como mesero, selecciona Mesa 4, agrega dos hamburguesas y revisa el resumen. Baja una cantidad hasta cero y vuelve a agregarla. Las mesas inactivas y platos agotados no deben aparecer.
2. Envía la comanda y comprueba que aparece su identificador. Recarga cocina y confirma que sigue allí. Envía otra comanda para la misma mesa y comprueba que tenga otro identificador.
3. Mantén cocina abierta y envía desde el otro celular. Con buena conexión, comprueba que llega en un máximo de cinco segundos y que se muestran mesa, hora, platos y cantidades. Envía varias comandas para comprobar el orden de llegada.
4. Prueba también una comanda incompleta y la cola vacía en un proyecto recién creado.

Referencias: https://supabase.com/docs/guides/getting-started/quickstarts/reactjs y https://vercel.com/docs/frameworks/frontend/vite
