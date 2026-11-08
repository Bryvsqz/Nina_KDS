# Configurar KDS desde cero

Este proyecto implementa la demo del primer sprint con datos ficticios. Necesitarás una cuenta en Supabase, una cuenta en Vercel y un repositorio Git accesible desde Vercel. Los nombres de menús pueden cambiar con el tiempo.

## 1. Crear el proyecto en Supabase

1. Entra a https://supabase.com/dashboard y crea una organización si se solicita.
2. Crea un proyecto nuevo. Elige un nombre, una contraseña para la base de datos y una región cercana a tus usuarios. Guarda la contraseña en un gestor seguro y espera a que termine la creación.
   En Security, activa **Enable Data API**, desactiva **Automatically expose new tables** y activa **Enable automatic RLS**. El script concede acceso explícito a las tablas necesarias.
3. Abre **SQL Editor**, crea una consulta nueva, pega todo el contenido de `supabase/sprint1.sql` y pulsa **Run**. Úsalo una sola vez en un proyecto nuevo. El script crea las tablas, reglas de acceso, función de envío y datos ficticios, y activa los cambios de `orders` en Realtime.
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

## 2. Ejecutar en tu computadora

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

## 3. Publicar en Vercel

1. Sube los archivos de este proyecto a un repositorio Git, por ejemplo en GitHub. El archivo `.env.local` está excluido por `.gitignore`. Mantén allí las credenciales locales.
2. Entra a https://vercel.com, crea tu cuenta y conecta el proveedor donde alojaste el repositorio.
3. Selecciona **Add New → Project**, importa el repositorio y elige la carpeta raíz del proyecto. Vercel debe detectar Vite. La compilación usa `npm run build` y publica `dist`.
4. En **Environment Variables**, agrega `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con los valores de Supabase. Selecciona los entornos donde ejecutarás la aplicación.
5. Pulsa **Deploy**. Abre la URL que entrega Vercel desde ambos celulares. Si cambias variables después de publicar, genera un nuevo despliegue para incorporarlas.

## 4. Comprobar la demo

1. Como mesero, selecciona Mesa 4, agrega dos hamburguesas y revisa el resumen. Baja una cantidad hasta cero y vuelve a agregarla. Las mesas inactivas y platos agotados no deben aparecer.
2. Envía la comanda y comprueba que aparece su identificador. Recarga cocina y confirma que sigue allí. Envía otra comanda para la misma mesa y comprueba que tenga otro identificador.
3. Mantén cocina abierta y envía desde el otro celular. Con buena conexión, comprueba que llega en un máximo de cinco segundos y que se muestran mesa, hora, platos y cantidades. Envía varias comandas para comprobar el orden de llegada.
4. Prueba también una comanda incompleta y la cola vacía en un proyecto recién creado. Las comandas de prueba se pueden eliminar desde SQL Editor antes de una nueva prueba.

La recuperación automática de envíos sin confirmación y la prevención de duplicados están previstas para el sprint 2. Si un envío queda sin confirmar, revisa la cola de cocina antes de repetirlo. Las pantallas de administración y cambios de estado pertenecen a sprints posteriores.

Referencias: https://supabase.com/docs/guides/getting-started/quickstarts/reactjs y https://vercel.com/docs/frameworks/frontend/vite
