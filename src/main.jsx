import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import './style.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabase = url && key ? createClient(url, key) : null;

function App() {
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('');
  const [tables, setTables] = useState([]);
  const [dishes, setDishes] = useState([]);
  const [orders, setOrders] = useState([]);
  const [table, setTable] = useState('');
  const [cart, setCart] = useState({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setRole(''); setOrders([]); setCart({}); setTable(''); return; }
    let active = true;
    async function load() {
      const [profile, tableResult, dishResult] = await Promise.all([
        supabase.from('profiles').select('role').eq('id', session.user.id).single(),
        supabase.from('restaurant_tables').select('id,name').eq('active', true).order('name'),
        supabase.from('dishes').select('id,name').eq('available', true).order('name'),
      ]);
      if (!active) return;
      if (profile.error || tableResult.error || dishResult.error) { setMessage('No se pudo cargar la cuenta o el catálogo. Revisa la configuración y los permisos.'); return; }
      setRole(profile.data.role); setTables(tableResult.data); setDishes(dishResult.data);
    }
    load();
    return () => { active = false; };
  }, [session]);

  useEffect(() => {
    if (!session || !['kitchen', 'admin'].includes(role)) return;
    let active = true;
    async function refresh() {
      const { data, error } = await supabase.from('orders').select('id,created_at,status,table_name,order_items(dish_name,quantity)').eq('status', 'Pendiente').order('created_at', { ascending: true }).order('id', { ascending: true });
      if (!active) return;
      if (error) setMessage('No se pudo actualizar la cola. Comprueba tu conexión.');
      else setOrders(data);
    }
    refresh();
    const channel = supabase.channel('kitchen-orders').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, refresh).subscribe((status) => { if (status === 'SUBSCRIBED') refresh(); });
    const timer = setInterval(refresh, 3000);
    return () => { active = false; clearInterval(timer); supabase.removeChannel(channel); };
  }, [session, role]);

  async function login(event) {
    event.preventDefault(); setMessage(''); setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false); if (error) setMessage('No se pudo iniciar sesión. Revisa el correo y la contraseña.');
  }
  async function send() {
    const items = Object.entries(cart).filter(([, quantity]) => quantity > 0).map(([dish_id, quantity]) => ({ dish_id, quantity }));
    if (!table || !items.length) { setMessage('Selecciona una mesa y al menos un plato.'); return; }
    setBusy(true); setMessage('');
    const { data, error } = await supabase.rpc('create_order', { p_table_id: table, p_items: items });
    setBusy(false);
    if (error) { setMessage('No se confirmó el envío. Comprueba la cola de cocina antes de volver a enviarlo.'); return; }
    setCart({}); setMessage(`Comanda confirmada: ${data}`);
  }
  if (!supabase) return <main><h1>Configuración pendiente</h1><p>Completa las variables de Supabase siguiendo la guía del proyecto.</p></main>;
  if (!session) return <main className="login"><div className="brand">KDS <span>· Cocina y servicio</span></div><h1>Bienvenido</h1><p>Ingresa con tu cuenta de trabajo.</p><form onSubmit={login}><label>Correo<input type="email" required value={email} onChange={e => setEmail(e.target.value)} /></label><label>Contraseña<input type="password" required value={password} onChange={e => setPassword(e.target.value)} /></label><button disabled={busy}>Ingresar</button></form>{message && <p role="status">{message}</p>}</main>;
  return <><header><div className="brand">KDS <span>· Cocina y servicio</span></div><button className="secondary" onClick={() => supabase.auth.signOut()}>Salir</button></header><main><div className="heading"><div><span className="eyebrow">OPERACIÓN</span><h1>{role === 'waiter' ? 'Nueva comanda' : 'Cola de cocina'}</h1><p>{role === 'waiter' ? 'Selecciona una mesa y agrega platos al pedido.' : 'Comandas pendientes, ordenadas por llegada.'}</p></div></div>{message && <div className="notice" role="status">{message}</div>}
  {role === 'waiter' && <><section className="card"><h2>1. Mesa</h2><label htmlFor="table">Mesa activa</label><select id="table" value={table} onChange={e => setTable(e.target.value)}><option value="">Seleccionar mesa</option>{tables.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></section><section className="card"><h2>2. Platos</h2>{dishes.map(d => <div className="dish" key={d.id}><strong>{d.name}</strong><div className="counter"><button aria-label={`Quitar ${d.name}`} className="secondary" onClick={() => setCart({...cart, [d.id]: Math.max(0, (cart[d.id] || 0) - 1)})}>−</button><span>{cart[d.id] || 0}</span><button aria-label={`Agregar ${d.name}`} className="secondary" onClick={() => setCart({...cart, [d.id]: (cart[d.id] || 0) + 1})}>+</button></div></div>)}</section><section className="card"><h2>3. Revisa y envía</h2><p><strong>{tables.find(t => t.id === table)?.name || 'Mesa pendiente'}</strong></p>{dishes.filter(d => cart[d.id] > 0).map(d => <p key={d.id}>{cart[d.id]} × {d.name}</p>)}{!Object.values(cart).some(n => n > 0) && <p>Agrega platos para ver el resumen.</p>}<button onClick={send} disabled={busy}>{busy ? 'Enviando…' : 'Enviar comanda'}</button></section></>}
  {['kitchen', 'admin'].includes(role) && <div className="queue">{orders.length === 0 ? <section className="card empty">No hay comandas pendientes.</section> : orders.map(order => <article className="card order" key={order.id}><div className="order-head"><h2>{order.table_name}</h2><span className="badge">Pendiente</span></div><p className="muted">{new Date(order.created_at).toLocaleTimeString('es-PE', {hour:'2-digit',minute:'2-digit'})} · #{order.id.slice(0, 8)}</p><ul>{order.order_items.map((item, index) => <li key={index}><b>{item.quantity} ×</b> {item.dish_name}</li>)}</ul></article>)}</div>}
  {!role && <p>Cargando cuenta…</p>}</main></>;
}
createRoot(document.getElementById('root')).render(<App />);
