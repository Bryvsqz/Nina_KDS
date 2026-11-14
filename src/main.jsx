import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import Kitchen from './Kitchen.jsx';
import WaiterService from './WaiterService.jsx';
import OrderDraft from './Waiter.jsx';
import TableManager from './TableManager.jsx';
import MenuManager from './MenuManager.jsx';
import PickupService from './PickupService.jsx';
import useHashNavigation from './useHashNavigation.js';
import LoadingStatus from './LoadingStatus.jsx';
import './style.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabase = url && key ? createClient(url, key) : null;

function Login() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  async function login(event) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    const fields = new FormData(event.currentTarget);
    setMessage('');
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: fields.get('email'),
      password: fields.get('password'),
    });
    setBusy(false);
    submitting.current = false;
    if (error) setMessage('No se pudo iniciar sesión. Revisa el correo y la contraseña.');
  }

  return <main className="login">
    <div className="brand">KDS <span>· Cocina y servicio</span></div>
    <h1>Bienvenido</h1>
    <p>Ingresa con tu cuenta de trabajo.</p>
    <form onSubmit={login}>
      <label>Correo<input name="email" type="email" autoComplete="username" required /></label>
      <label>Contraseña<input name="password" type="password" autoComplete="current-password" required /></label>
      <button disabled={busy} aria-busy={busy}>{busy ? 'Ingresando…' : 'Ingresar'}</button>
    </form>
    {message && <p className="field-error" role="alert">{message}</p>}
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
const isAdminView = value => adminViews.some(([id]) => id === value)
  || /^service:table:[0-9a-f-]{36}$/i.test(value);

function Admin({ userId, onUnsavedMenuChange }) {
  const [route, navigate] = useHashNavigation('admin', 'kitchen', isAdminView);
  const view = route.startsWith('service:table:') ? 'service' : route;
  return <>
    <nav className="service-nav" aria-label="Vista de administración">
      {adminViews.map(([id, label]) => <button key={id} className={view === id ? undefined : 'secondary'}
        aria-pressed={view === id} onClick={() => navigate(id)}>{label}</button>)}
    </nav>
    {view === 'kitchen' && <Kitchen supabase={supabase} canStart={false} />}
    {view === 'service' && <WaiterService supabase={supabase} userId={userId} readOnly
      selectedTableId={route.startsWith('service:table:') ? route.slice('service:table:'.length) : null}
      onSelectTable={id => navigate(`service:table:${id}`)} onBackToTables={() => navigate('service')} />}
    <div hidden={view !== 'tables'}>
      <TableManager supabase={supabase} />
    </div>
    <div hidden={view !== 'draft'}>
      <OrderDraft supabase={supabase} userId={userId} pickup />
    </div>
    {view === 'pickup' && <PickupService supabase={supabase} />}
    <div hidden={view !== 'menu'}>
      <MenuManager supabase={supabase} active={view === 'menu'} onUnsavedChange={onUnsavedMenuChange} />
    </div>
  </>;
}

function Staff({ userId }) {
  const [role, setRole] = useState(null);
  const [profileState, setProfileState] = useState('loading');
  const [unsavedMenu, setUnsavedMenu] = useState(false);
  const profileRequest = useRef(0);

  const loadProfile = useCallback(async () => {
    const request = ++profileRequest.current;
    setProfileState('loading');
    const { data, error } = await supabase.from('profiles').select('role').eq('id', userId)
      .maybeSingle().abortSignal(AbortSignal.timeout(8000));
    if (request !== profileRequest.current) return;
    setRole(error ? null : data?.role ?? null);
    setProfileState(error || !data?.role ? 'error' : 'ready');
  }, [userId]);

  useEffect(() => {
    loadProfile();
    window.addEventListener('online', loadProfile);
    return () => {
      profileRequest.current += 1;
      window.removeEventListener('online', loadProfile);
    };
  }, [loadProfile]);

  function signOut() {
    if (unsavedMenu && !window.confirm('Tienes cambios del menú sin guardar. ¿Salir y descartarlos?')) return;
    supabase.auth.signOut();
  }

  return <>
    <header>
      <div className="brand">KDS <span>· Cocina y servicio</span></div>
      <button className="secondary" onClick={signOut}>Salir</button>
    </header>
    <main>
      {role === 'waiter' && <WaiterService supabase={supabase} userId={userId} />}
      {role === 'kitchen' && <Kitchen supabase={supabase} canStart />}
      {role === 'admin' && <Admin userId={userId} onUnsavedMenuChange={setUnsavedMenu} />}
      {!role && <div className="card">
        {profileState === 'error'
          ? <p role="alert">No se pudo cargar la cuenta. Revisa la conexión o pide al administrador que confirme tu rol.</p>
          : <LoadingStatus>Cargando cuenta…</LoadingStatus>}
        {profileState === 'error' && <button onClick={loadProfile}>Reintentar</button>}
      </div>}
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
  if (session === undefined) return <main><LoadingStatus>Cargando sesión…</LoadingStatus></main>;
  if (!session) return <Login />;
  return <Staff key={session.user.id} userId={session.user.id} />;
}

createRoot(document.getElementById('root')).render(<App />);
