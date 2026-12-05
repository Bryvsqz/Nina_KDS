import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import Kitchen from './Kitchen.jsx';
import WaiterService from './WaiterService.jsx';
import TableManager from './TableManager.jsx';
import MenuManager from './MenuManager.jsx';
import Sales from './Sales.jsx';
import LoadingStatus from './LoadingStatus.jsx';
import { createOrderGateway } from './orderGateway.js';
import Icon from './Icon.jsx';
import useOrderSound from './useOrderSound.js';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/jetbrains-mono';
import '@fortawesome/fontawesome-free/css/fontawesome.css';
import '@fortawesome/fontawesome-free/css/solid.css';
import '@fortawesome/fontawesome-free/css/regular.css';
import './style.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabase = url && key ? createClient(url, key) : null;
const orderGateway = supabase && createOrderGateway(supabase);
const roleLabels = { waiter: 'Mesero', kitchen: 'Cocina', admin: 'Admin' };

function Brand({ role }) {
  return <div className="brand">
    <span className="brand-mark"><Icon name="utensils" /></span>
    <div className="brand-content">
      <strong>Nina KDS</strong>
      <span className={`brand-role ${role ?? 'login-role'}`}>{roleLabels[role] ?? 'Ingreso'}</span>
    </div>
  </div>;
}

function Login() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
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

  return <><header className="app-header"><Brand /></header><main className="login-layout">
    <section className="login" aria-labelledby="login-title">
      <div className="login-intro"><span className="brand-mark"><Icon name="utensils" /></span>
        <h1 id="login-title">Acceso al Sistema</h1>
        <p>Nina KDS</p>
      </div>
      <form onSubmit={login}>
        <label htmlFor="login-email">Correo electrónico</label>
        <div className="password-field"><Icon name="envelope" regular /><input id="login-email" name="email" type="email" autoComplete="username" placeholder="ej. mesero@nina.pe" required /></div>
        <label htmlFor="login-password">Contraseña</label>
        <div className="password-field">
          <Icon name="lock" /><input id="login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="••••••••" required />
          <button className="secondary" type="button" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            aria-controls="login-password" onClick={() => setShowPassword(value => !value)}><Icon name={showPassword ? 'eye-slash' : 'eye'} regular /></button>
        </div>
        {message && <p className="field-error" role="alert">{message}</p>}
        <button className="login-submit" aria-label="Ingresar" disabled={busy} aria-busy={busy}><Icon name="right-to-bracket" /> {busy ? 'Ingresando…' : 'Ingresar al Sistema'}</button>
      </form>
      <footer><Icon name="shield-halved" /> Nina KDS</footer>
    </section>
  </main></>;
}

function AdminSettings({ view, navigate, onUnsavedMenuChange }) {
  return <div hidden={!['settings', 'menu', 'sales'].includes(view)}>
    <div className="admin-heading"><strong>Panel de Administración</strong>
      <nav className="admin-nav" aria-label="Ajustes">
        <button aria-label="Editar menú" aria-pressed={view === 'menu'} onClick={() => navigate('menu')}>Carta &amp; Stock</button>
        <button aria-label="Administrar mesas" aria-pressed={view === 'settings'} onClick={() => navigate('settings')}>Mesas</button>
        <button aria-pressed={view === 'sales'} onClick={() => navigate('sales')}>Ventas</button>
      </nav>
    </div>
    {view === 'settings' && <TableManager supabase={supabase} />}
    {view === 'sales' && <Sales supabase={supabase} />}
    <div hidden={view !== 'menu'}>
      <MenuManager supabase={supabase} active={view === 'menu'} onUnsavedChange={onUnsavedMenuChange} />
    </div>
  </div>;
}

function Staff({ userId }) {
  const [role, setRole] = useState(null);
  const [profileState, setProfileState] = useState('loading');
  const [unsavedMenu, setUnsavedMenu] = useState(false);
  const profileRequest = useRef(0);
  const sound = useOrderSound(orderGateway, role);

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
    <header className="app-header">
      <Brand role={role} />
      <div className="header-controls">
        <span className={`role-chip ${role ?? ''}`}><Icon name={role === 'kitchen' ? 'fire' : role === 'admin' ? 'sliders' : 'bell-concierge'} /> {roleLabels[role] ?? 'Ingreso'}</span>
        {role && <button type="button" className="header-bell" onClick={sound.toggle} aria-pressed={sound.enabled}
          aria-label={sound.enabled ? 'Silenciar timbre' : 'Activar timbre'} title={sound.enabled ? 'Silenciar timbre' : 'Activar timbre'}>
          <Icon name={sound.enabled ? 'bell' : 'bell-slash'} />
        </button>}
        <button onClick={signOut} aria-label="Salir" title="Salir"><Icon name="right-from-bracket" /></button>
      </div>
    </header>
    <main className={role === 'waiter' || role === 'admin' ? 'waiter-main' : undefined}>
      {role === 'waiter' && <WaiterService supabase={supabase} orderGateway={orderGateway} userId={userId} />}
      {role === 'kitchen' && <Kitchen orderGateway={orderGateway} />}
      {role === 'admin' && <WaiterService supabase={supabase} orderGateway={orderGateway} userId={userId} admin
        renderSettings={(view, navigate) => <AdminSettings view={view} navigate={navigate} onUnsavedMenuChange={setUnsavedMenu} />} />}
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
