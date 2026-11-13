import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import Kitchen from './Kitchen.jsx';
import WaiterService from './WaiterService.jsx';
import OrderDraft from './Waiter.jsx';
import TableManager from './TableManager.jsx';
import MenuManager from './MenuManager.jsx';
import PickupService from './PickupService.jsx';
import './style.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabase = url && key ? createClient(url, key) : null;

function Login() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function login(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setMessage('');
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: fields.get('email'),
      password: fields.get('password'),
    });
    setBusy(false);
    if (error) setMessage('No se pudo iniciar sesión. Revisa el correo y la contraseña.');
  }

  return <main className="login">
    <div className="brand">KDS <span>· Cocina y servicio</span></div>
    <h1>Bienvenido</h1>
    <p>Ingresa con tu cuenta de trabajo.</p>
    <form onSubmit={login}>
      <label>Correo<input name="email" type="email" autoComplete="username" required /></label>
      <label>Contraseña<input name="password" type="password" autoComplete="current-password" required /></label>
      <button disabled={busy}>Ingresar</button>
    </form>
    {message && <p role="status">{message}</p>}
  </main>;
}

const adminViews = [
  ['kitchen', 'Cocina'],
  ['service', 'Mesas'],
  ['tables', 'Administrar mesas'],
  ['menu', 'Editar menú'],
  ['draft', 'Nuevo para llevar'],
  ['pickup', 'Retiros'],
];

function Admin({ userId }) {
  const [view, setView] = useState('kitchen');
  return <>
    <nav className="service-nav" aria-label="Vista de administración">
      {adminViews.map(([id, label]) => <button key={id} className={view === id ? undefined : 'secondary'}
        aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
    </nav>
    {view === 'kitchen' && <Kitchen supabase={supabase} canStart={false} />}
    {view === 'service' && <WaiterService supabase={supabase} userId={userId} readOnly />}
    <div hidden={view !== 'tables'}>
      <TableManager supabase={supabase} />
    </div>
    <div hidden={view !== 'draft'}>
      <OrderDraft supabase={supabase} userId={userId} pickup />
    </div>
    {view === 'pickup' && <PickupService supabase={supabase} />}
    {view === 'menu' && <MenuManager supabase={supabase} />}
  </>;
}

function Staff({ userId }) {
  const [role, setRole] = useState(null);
  const [profileError, setProfileError] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadProfile() {
      const { data, error } = await supabase.from('profiles').select('role').eq('id', userId)
        .maybeSingle().abortSignal(AbortSignal.timeout(8000));
      if (!active) return;
      setProfileError(Boolean(error) || !data);
      if (!error) setRole(data?.role ?? null);
    }
    loadProfile();
    window.addEventListener('online', loadProfile);
    return () => {
      active = false;
      window.removeEventListener('online', loadProfile);
    };
  }, [userId]);

  return <>
    <header>
      <div className="brand">KDS <span>· Cocina y servicio</span></div>
      <button className="secondary" onClick={() => supabase.auth.signOut()}>Salir</button>
    </header>
    <main>
      {role === 'waiter' && <WaiterService supabase={supabase} userId={userId} />}
      {role === 'kitchen' && <Kitchen supabase={supabase} canStart />}
      {role === 'admin' && <Admin userId={userId} />}
      {!role && <p role="status">{profileError ? 'No se pudo cargar la cuenta. Revisa la conexión y los permisos.' : 'Cargando cuenta…'}</p>}
    </main>
  </>;
}

function App() {
  const [session, setSession] = useState(undefined);

  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase) return <main><h1>Configuración pendiente</h1><p>Completa las variables de Supabase siguiendo la guía del proyecto.</p></main>;
  if (session === undefined) return <main><p role="status">Cargando sesión…</p></main>;
  if (!session) return <Login />;
  return <Staff key={session.user.id} userId={session.user.id} />;
}

createRoot(document.getElementById('root')).render(<App />);
