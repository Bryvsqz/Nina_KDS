import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const wholeOrderMigration = '20261123000000_comandas_completas.sql';

async function setupDatabase(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    create publication supabase_realtime;
  `);
  // pgcrypto is not bundled by PGlite; gen_random_uuid is built into PostgreSQL.
  const initial = (await readFile(new URL('../supabase/sprint1.sql', import.meta.url), 'utf8'))
    .replace('create extension if not exists pgcrypto;', '');
  await db.exec(initial);
  const migrationDir = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(migrationDir)).filter(name => name.endsWith('.sql')).sort();
  for (const name of migrations.filter(name => name < wholeOrderMigration)) {
    await db.exec(await readFile(new URL(name, migrationDir), 'utf8'));
  }

  const actors = Object.fromEntries(['admin', 'waiter', 'otherWaiter', 'kitchen', 'unknown'].map(role => [role, randomUUID()]));
  for (const [role, id] of Object.entries(actors)) {
    await db.query('insert into auth.users(id) values ($1)', [id]);
    if (role !== 'unknown') await db.query('insert into public.profiles(id, role) values ($1, $2)', [id, role === 'otherWaiter' ? 'waiter' : role]);
  }
  async function as(actor = 'waiter') {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [actors[actor] ?? '']);
    await db.exec(`set role ${actor === 'anon' ? 'anon' : 'authenticated'}`);
  }
  async function rpc(name, values = [], actor = 'waiter') {
    await as(actor);
    return (await db.query(`select public.${name}(${values.map((_, i) => `$${i + 1}`).join(',')}) as result`, values)).rows[0].result;
  }
  const rejects = (promise, pattern = /Acceso denegado|permission denied/) => assert.rejects(promise, pattern);
  const owner = async (sql, params = []) => { await db.exec('reset role'); return db.query(sql, params); };
  const table = (await owner("select id from public.restaurant_tables where name = 'Mesa 1'")).rows[0].id;
  const dish = (await owner("select id from public.dishes where name = 'Hamburguesa'")).rows[0].id;
  const account = () => rpc('get_table_account', [table]);
  const save = (price, actor = 'admin') => rpc('save_menu_item', [dish, 'Hamburguesa', true, 'Platos', price], actor);
  async function submit(quantity = 1, actor = 'waiter', request = randomUUID()) {
    const epoch = (await owner('select last_released_at from public.restaurant_tables where id = $1', [table])).rows[0].last_released_at;
    return rpc('submit_order', [request, table, JSON.stringify([{ dish_id: dish, quantity }]), epoch], actor);
  }
  async function complete(orderId, actor = 'waiter') {
    await rpc('start_preparation', [orderId], 'kitchen');
    const items = (await owner('select id, quantity from public.order_items where order_id = $1', [orderId])).rows;
    for (const item of items) {
      for (let i = 0; i < item.quantity; i++) await rpc('mark_portion_ready', [item.id, i], 'kitchen');
      for (let i = 0; i < item.quantity; i++) await rpc('deliver_portion', [item.id, i], actor);
    }
    return items[0].id;
  }
  async function payCurrent() {
    const bill = (await account()).bills.find(b => b.status === 'open');
    return rpc('mark_bill_paid', [bill.id, bill.version]);
  }
  async function migrateOrders(name = wholeOrderMigration) {
    await db.exec('reset role');
    await db.exec(await readFile(new URL(name, migrationDir), 'utf8'));
  }
  return { db, actors, as, rpc, rejects, owner, table, dish, account, save, submit, complete, payCurrent, migrateOrders };
}

test('Nina activa las cuentas y administración comparte el servicio completo', async t => {
  const { actors, rpc, rejects, owner, table, account, save, submit, migrateOrders } = await setupDatabase(t);
  await migrateOrders();
  assert.equal((await account()).enabled, false);
  await migrateOrders('20261124000000_nina_servicio_admin.sql');
  assert.equal((await account()).enabled, true);
  assert.equal((await rpc('get_table_account', [table], 'admin')).enabled, true);
  await rejects(submit(1, 'admin'), /no tiene precio/);
  await save('12.50');
  const order = await submit(2, 'admin');
  const move = (action, version, actor = 'admin') => rpc('transition_order', [order, action, version], actor);
  await rejects(move('start', 0, 'waiter'));
  await move('start', 0);
  await move('ready', 1);
  await rejects(move('deliver', 2, 'kitchen'));
  await move('deliver', 2);
  await move('undo_delivery', 3);
  await move('deliver', 4);
  const current = await rpc('get_table_account', [table], 'admin');
  const bill = current.bills[0];
  const args = [bill.id, current.visit_id, bill.version];
  await rejects(rpc('pay_and_release_table', args, 'kitchen'));
  const receipt = await rpc('pay_and_release_table', args, 'admin');
  assert.equal(Number(receipt.total), 25);
  assert.deepEqual(await rpc('pay_and_release_table', args, 'admin'), receipt);
  assert.equal((await account()).visit_id, null);
  assert.equal((await owner('select paid_by from public.table_bills where id = $1', [bill.id])).rows[0].paid_by, actors.admin);
  await rejects(rpc('mark_bill_paid', [bill.id, bill.version], 'admin'));
});

test('ciclo histórico de cuentas antes de la migración a comandas completas', async t => {
  const { db, actors, as, rpc, rejects, owner, table, dish, account, save, submit, complete, payCurrent } = await setupDatabase(t);

  await t.test('la migración conserva precios desconocidos y no activa cuentas', async () => {
    assert.equal((await rpc('get_billing_status', [], 'admin')).enabled, false);
    assert.equal((await owner('select price from public.dishes where id = $1', [dish])).rows[0].price, null);
    await rejects(rpc('enable_table_billing', [], 'admin'), /Asigna un precio/);
  });
  await t.test('validación de precio y permisos, incluidas funciones privadas', async () => {
    for (const price of ['-1', '1.234', 'NaN', 'Infinity', '100000000', null]) await rejects(save(price), /precio/);
    for (const actor of ['waiter', 'kitchen', 'unknown', 'anon']) await rejects(save('10.50', actor));
    for (const actor of ['waiter', 'kitchen', 'unknown', 'anon']) await rejects(rpc('enable_table_billing', [], actor));
    for (const actor of ['kitchen', 'unknown', 'anon']) await rejects(rpc('get_table_account', [table], actor));
    await as('waiter');
    await rejects(db.query('select kds_private.submit_order_service($1,$2,$3,null,\'table\')', [randomUUID(), table, '[]']));
    await rejects(db.query('select kds_private.lock_order_bill($1)', [randomUUID()]));
    await rejects(db.query('update public.dishes set price = 0 where id = $1', [dish]));
    await save('0');
    assert.equal((await owner('select price from public.dishes where id = $1', [dish])).rows[0].price, '0.00');
    await save('10.50');
    await rpc('save_menu_item', [null, 'Agua', true, 'Bebidas', '1.00'], 'admin');
    await owner('update public.dishes set price = 12 where available and price is null');
  });
  await t.test('preactivación mantiene servicio, retiro y liberación antiguos', async () => {
    const legacy = await rpc('submit_order', [randomUUID(), table, JSON.stringify([{ dish_id: dish, quantity: 1 }])]);
    assert.equal((await owner('select bill_id from public.orders where id = $1', [legacy])).rows[0].bill_id, null);
    await rejects(rpc('enable_table_billing', [], 'admin'), /Libera todas/);
    await rpc('cancel_order', [legacy]);
    await rpc('release_table', [table]);
    const pickup = await rpc('submit_pickup_order', [randomUUID(), 'Prueba retiro', JSON.stringify([{ dish_id: dish, quantity: 1 }])], 'admin');
    await rpc('start_preparation', [pickup], 'kitchen');
    const item = (await owner('select id from public.order_items where order_id = $1', [pickup])).rows[0].id;
    await rpc('mark_portion_ready', [item, 0], 'kitchen');
    await rpc('complete_pickup', [pickup], 'admin');
  });
  await t.test('activación exige salón libre y conserva historial sin cuentas', async () => {
    await rpc('enable_table_billing', [], 'admin');
    await rpc('enable_table_billing', [], 'admin');
    assert.equal((await rpc('get_billing_status', [], 'admin')).enabled, true);
    assert.equal((await account()).bills.length, 0);
    await rejects(rpc('submit_order', [randomUUID(), table, JSON.stringify([{ dish_id: dish, quantity: 1 }])]), /Actualiza la app/);
    await rejects(rpc('create_order', [table, JSON.stringify([{ dish_id: dish, quantity: 1 }])]), /Actualiza la app/);
    await rpc('save_menu_item', [dish, 'Hamburguesa', true, 'Platos'], 'admin');
    assert.equal((await owner('select price from public.dishes where id = $1', [dish])).rows[0].price, '10.50');
    await rejects(rpc('save_dish', [null, 'Producto antiguo sin precio', true], 'admin'), /Asigna un precio/);
    await rpc('save_menu_item', [null, 'Cortesía', true, 'Especiales', '0.00'], 'admin');
  });

  let firstOrder, firstItem, visit, billId;
  await t.test('varios meseros acumulan pedidos; reintentar no duplica y se bloquea pago incompleto', async () => {
    const request = randomUUID();
    firstOrder = await submit(2, 'waiter', request);
    assert.equal(await submit(2, 'waiter', request), firstOrder);
    const otherOrder = await submit(1, 'otherWaiter');
    let current = await account();
    visit = current.visit_id;
    billId = current.bills[0].id;
    assert.equal(current.bills.length, 1);
    assert.equal(Number(current.total_due), 31.5);
    await rejects(rpc('mark_bill_paid', [billId, current.bills[0].version]), /Termina de preparar/);
    await rejects(rpc('release_table', [table, visit]), /Cierra todas/);
    await rejects(rpc('release_table', [table]), /Actualiza la app/);
    firstItem = await complete(firstOrder, 'otherWaiter');
    await complete(otherOrder);
    await owner("update public.orders set completed_at = now() - interval '1 hour' where id = $1", [firstOrder]);
    current = await rpc('get_table_account', [table], 'otherWaiter');
    assert.equal(Number(current.total_due), 31.5);
    assert.equal(current.bills[0].has_pending, false);
  });
  await t.test('cambios del menú no revalorizan consumos; cancelación cobra solo entregas', async () => {
    await save('15.00');
    await rpc('save_dish', [dish, 'Hamburguesa nueva', true], 'admin');
    const partial = await submit(3);
    const item = (await owner('select * from public.order_items where order_id = $1', [partial])).rows[0];
    assert.equal(item.unit_price, '15.00');
    await rpc('start_preparation', [partial], 'kitchen');
    await rpc('mark_portion_ready', [item.id, 0], 'kitchen');
    await rpc('deliver_portion', [item.id, 0]);
    const before = (await account()).bills[0].version;
    await rpc('cancel_order', [partial]);
    const current = await account();
    assert.equal(Number(current.total_due), 46.5);
    const line = current.bills[0].items.find(line => line.id === item.id);
    assert.equal(line.quantity, 1);
    assert.equal(Number(line.subtotal), 15);
    assert.equal(current.bills[0].items.find(line => line.id === firstItem).dish_name, 'Hamburguesa');
    await rejects(rpc('mark_bill_paid', [billId, before]), /cuenta cambió/);
  });
  await t.test('pago auditado, idempotente y separado de limpieza; cuenta cerrada no admite correcciones', async () => {
    const current = await account();
    for (const actor of ['admin', 'kitchen', 'unknown', 'anon']) await rejects(rpc('mark_bill_paid', [billId, current.bills[0].version], actor));
    const paid = await payCurrent();
    assert.equal(Number(paid.total), 46.5);
    assert.deepEqual(await rpc('mark_bill_paid', [billId, current.bills[0].version]), paid);
    const state = (await rpc('get_service_tables')).find(row => row.id === table);
    assert.equal(state.occupied, true);
    assert.equal(state.paid, true);
    assert.equal(state.has_open_bill, false);
    const row = (await owner('select * from public.table_bills where id = $1', [billId])).rows[0];
    assert.equal(row.paid_by, actors.waiter);
    await rejects(rpc('undo_deliver_portion', [firstItem, 2]), /pagada/);
    await rejects(rpc('undo_portion_ready', [firstItem, 2], 'kitchen'), /pagada/);
    await rejects(rpc('cancel_order', [firstOrder]), /pagada/);
    await rejects(rpc('undo_deliver_portion', [firstItem, 2], 'unknown'));
    await rejects(rpc('release_table', [table, visit], 'admin'));
  });
  await t.test('consumo después del pago abre cuenta adicional; pago anterior no la salda', async () => {
    const extra = await submit();
    let current = await account();
    assert.equal(current.visit_id, visit);
    assert.equal(current.bills.length, 2);
    assert.equal(Number(current.total_paid), 46.5);
    assert.equal(Number(current.total_due), 15);
    await rpc('mark_bill_paid', [billId, 0]);
    assert.equal(Number((await account()).total_due), 15);
    await rejects(rpc('release_table', [table, visit]), /Cierra todas/);
    await complete(extra);
    await payCurrent();
    await rpc('release_table', [table, visit]);
    current = await account();
    assert.equal(current.visit_id, null);
    assert.equal(current.bills.length, 0);
  });
  await t.test('visita nueva independiente; reintento de liberación anterior no libera clientes nuevos', async () => {
    const newOrder = await submit();
    let current = await account();
    assert.notEqual(current.visit_id, visit);
    assert.equal(current.bills.length, 1);
    assert.equal(Number(current.total_paid), 0);
    assert.equal(Number(current.total_due), 15);
    await rejects(rpc('submit_order', [randomUUID(), table, JSON.stringify([{ dish_id: dish, quantity: 1 }]), null]), /Vuelve a seleccionar/);
    await rpc('release_table', [table, visit]);
    assert.equal((await rpc('get_service_tables')).find(row => row.id === table).occupied, true);
    await rpc('cancel_order', [newOrder]);
    current = await account();
    assert.equal(Number(current.total_due), 0);
    assert.equal(Number((await payCurrent()).total), 0);
    await rpc('release_table', [table, current.visit_id]);
  });
  await t.test('pedido antes del pago invalida versión; pago antes del pedido abre otra cuenta', async () => {
    const order = await submit();
    await complete(order);
    const stale = (await account()).bills[0];
    const next = await submit();
    await rejects(rpc('mark_bill_paid', [stale.id, stale.version]), /cuenta cambió/);
    await rpc('cancel_order', [next]);
    await payCurrent();
    await submit();
    assert.equal((await account()).bills.filter(row => row.status === 'open').length, 1);
    assert.equal((await account()).bills.filter(row => row.status === 'paid').length, 1);
  });
  await t.test('RLS impide acceso de cocina a cuentas y escritura directa de meseros', async () => {
    await as('kitchen');
    assert.equal((await db.query('select * from public.table_bills')).rows.length, 0);
    assert.equal((await db.query('select * from public.table_visits')).rows.length, 0);
    await as('waiter');
    await rejects(db.query("update public.table_bills set status = 'paid'"));
    await rejects(db.query('delete from public.table_visits'));
    await rejects(db.query('select * from kds_private.billing_settings'));
  });
  await t.test('los auxiliares elevados y las implementaciones anteriores no son ejecutables por clientes', async () => {
    const exposed = await owner(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'kds_private' and (p.proname like '%_service' or p.proname in
        ('lock_order_bill', 'require_billing_staff', 'check_menu_price', 'bump_bill_version'))
      and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))`);
    assert.deepEqual(exposed.rows, []);
    const elevatedEndpoints = await owner(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('get_billing_status','enable_table_billing','get_service_tables',
        'get_table_account','mark_bill_paid','save_menu_item','release_table','submit_order','start_preparation') and p.prosecdef`);
    assert.deepEqual(elevatedEndpoints.rows, []);
  });
});

test('migración y ciclo de comandas completas con autorización de PostgreSQL', async t => {
  const { db, actors, as, rpc, rejects, owner, table, dish, account, save, submit, payCurrent, migrateOrders } = await setupDatabase(t);
  const tableState = async () => (await rpc('get_service_tables')).find(row => row.id === table);
  const transition = (id, action, version, actor) => rpc('transition_order', [id, action, version], actor);
  const paymentArgs = current => [current.bills.find(bill => bill.status === 'open').id,
    current.visit_id, current.bills.find(bill => bill.status === 'open').version];
  const quantities = async id => (await owner(
    'select quantity, ready_quantity, delivered_quantity from public.order_items where order_id = $1 order by quantity', [id],
  )).rows;
  const ready = async id => {
    await transition(id, 'start', 0, 'kitchen');
    await transition(id, 'ready', 1, 'admin');
  };
  let oldOrder, oldItem, oldPayment, first, second;

  await t.test('rechaza la migración con comandas activas y conserva el historial cerrado', async () => {
    await owner('update public.dishes set price = 10.50 where available');
    await rpc('enable_table_billing', [], 'admin');
    oldOrder = await submit(2);
    const legacy = (await owner('select id from public.order_items where order_id = $1', [oldOrder])).rows[0];
    oldItem = legacy.id;

    await rejects(migrateOrders(), /Cierra las comandas/);
    await db.exec('rollback');
    await rpc('start_preparation', [oldOrder], 'kitchen');
    await rpc('mark_portion_ready', [oldItem, 0], 'kitchen');
    await rpc('deliver_portion', [oldItem, 0]);
    await rpc('cancel_order', [oldOrder]);
    const { visit_id: visit } = await account();
    oldPayment = await payCurrent();
    await rpc('release_table', [table, visit]);
    await migrateOrders();

    assert.deepEqual(await quantities(oldOrder), [{ quantity: 2, ready_quantity: 1, delivered_quantity: 1 }]);
    assert.equal((await owner('select paid_total from public.table_bills where id = $1', [oldPayment.id])).rows[0].paid_total, '10.50');
    assert.equal((await owner('select count(*)::int as count from kds_private.portion_events where order_id = $1', [oldOrder])).rows[0].count, 2);
    await rejects(rpc('mark_portion_ready', [oldItem, 1], 'kitchen'));
    await rejects(rpc('mark_bill_paid', [oldPayment.id, 0]));
    await rejects(rpc('release_table', [table, visit]));
  });

  await t.test('dos envíos comparten cuenta y cada comanda cambia entera', async () => {
    const requestId = randomUUID();
    const epoch = (await tableState()).last_released_at;
    const lines = [{ dish_id: dish, quantity: 2, note: 'Sin picante' }, { dish_id: dish, quantity: 3, note: 'Aparte' }];
    const args = [requestId, table, JSON.stringify(lines), epoch];
    first = await rpc('submit_order', args);
    assert.equal(await rpc('submit_order', args), first);
    await save('15', 'admin');
    second = await submit(1, 'otherWaiter');

    const current = await account();
    assert.equal(current.bills.length, 1);
    assert.equal(Number(current.total_due), 67.5);
    assert.equal((await tableState()).service_status, 'pending');
    await rejects(rpc('pay_and_release_table', paymentArgs(current)), /Termina de preparar/);
    await rejects(transition(first, 'start', 0, 'admin'));
    await rejects(transition(first, 'cancel', 0, 'otherWaiter'));
    await ready(first);
    assert.equal((await tableState()).service_status, 'ready');
    assert.deepEqual(await quantities(first), [
      { quantity: 2, ready_quantity: 2, delivered_quantity: 0 },
      { quantity: 3, ready_quantity: 3, delivered_quantity: 0 },
    ]);
    await transition(first, 'reopen', 2, 'admin');
    await rejects(transition(first, 'deliver', 2, 'waiter'), /La comanda cambió/);
    await transition(first, 'ready', 3, 'kitchen');
    const delivered = await transition(first, 'deliver', 4, 'otherWaiter');
    assert.ok(delivered.completed_at);
    assert.equal(delivered.status, 'Entregada');
    assert.equal((await tableState()).service_status, 'pending');
    assert.deepEqual(await transition(first, 'deliver', 4, 'otherWaiter'), delivered);
    assert.deepEqual(await quantities(first), [
      { quantity: 2, ready_quantity: 2, delivered_quantity: 2 },
      { quantity: 3, ready_quantity: 3, delivered_quantity: 3 },
    ]);
    await owner("update public.orders set completed_at = now() - interval '1 hour' where id = $1", [first]);
    await as('otherWaiter');
    assert.equal((await db.query('select id from public.orders where id = $1', [first])).rows[0].id, first);
    await transition(first, 'undo_delivery', 5, 'waiter');
    assert.deepEqual(await transition(first, 'deliver', 4, 'otherWaiter'), {
      id: first, status: 'Lista', version: 6, completed_at: null,
    });
    await transition(first, 'deliver', 6, 'waiter');
    await transition(second, 'cancel', 0, 'otherWaiter');
    assert.equal((await tableState()).service_status, 'attended');
    assert.equal(Number((await account()).total_due), 52.5);
    const events = await owner('select actor_id, action from kds_private.order_transition_events where order_id = $1 order by previous_version', [first]);
    assert.equal(events.rows.length, 7);
    assert.deepEqual(events.rows[4], { actor_id: actors.otherWaiter, action: 'deliver' });
  });

  await t.test('versiona cobro, libera en la misma operación y protege la siguiente visita', async () => {
    const stalePayment = paymentArgs(await account());
    const epoch = (await tableState()).last_released_at;
    const extra = await submit();
    await rejects(rpc('pay_and_release_table', stalePayment), /La cuenta cambió/);
    await transition(extra, 'cancel', 0, 'waiter');

    const args = paymentArgs(await account());
    await rejects(rpc('pay_and_release_table', args, 'admin'));
    await rejects(rpc('pay_and_release_table', [args[0], randomUUID(), args[2]]), /no pertenece/);
    const paid = await rpc('pay_and_release_table', args);
    assert.equal(Number(paid.total), 52.5);
    assert.equal(paid.visit_id, args[1]);
    assert.equal((await tableState()).service_status, 'free');
    assert.equal((await account()).visit_id, null);
    await rejects(transition(first, 'undo_delivery', 7, 'waiter'), /cuenta abierta/);
    await rejects(rpc('submit_order', [randomUUID(), table, JSON.stringify([{ dish_id: dish, quantity: 1 }]), epoch]), /Vuelve a seleccionar/);

    const zero = await submit();
    await transition(zero, 'cancel', 0, 'waiter');
    const later = await account();
    assert.notEqual(later.visit_id, paid.visit_id);
    assert.deepEqual(await rpc('pay_and_release_table', args), paid);
    assert.equal((await tableState()).visit_id, later.visit_id);
    assert.equal(Number((await rpc('pay_and_release_table', paymentArgs(later))).total), 0);
    assert.equal((await tableState()).service_status, 'free');
  });

  await t.test('mesero y administración toman y confirman retiros con nota y referencia', async () => {
    const items = JSON.stringify([{ dish_id: dish, quantity: 3, note: 'Empacar separado' }]);
    await rejects(rpc('submit_pickup_order', [randomUUID(), 'Retiro', items], 'kitchen'));
    for (const actor of ['waiter', 'admin']) {
      const order = await rpc('submit_pickup_order', [randomUUID(), actor + ' retiro', items], actor);
      await ready(order);
      const result = await transition(order, 'deliver', 2, actor);
      assert.equal(result.status, 'Entregada');
      assert.ok(result.completed_at);
      assert.deepEqual(await quantities(order), [{ quantity: 3, ready_quantity: 3, delivered_quantity: 3 }]);
      await rejects(transition(order, 'undo_delivery', 3, 'waiter'));
    }
    await rejects(transition(first, 'deliver', 6, 'anon'));
  });

  await t.test('solo administración configura zonas y capacidades de mesa', async () => {
    const args = [null, 'Barra 1', 'Barra', 4];
    await rejects(rpc('save_table_details', args));
    const id = await rpc('save_table_details', args, 'admin');
    const row = (await rpc('get_service_tables')).find(entry => entry.id === id);
    assert.deepEqual([row.name, row.zone, row.capacity, row.service_status], ['Barra 1', 'Barra', 4, 'free']);
    await rpc('save_table_details', [id, 'Barra 1', null, null], 'admin');
    assert.equal((await rpc('get_service_tables')).find(entry => entry.id === id).zone, null);
  });
});

test('stock, notas, retiros y ventas de Nina KDS', async t => {
  const { db, as, rpc, rejects, owner, table, dish, account, save, migrateOrders } = await setupDatabase(t);
  await migrateOrders();
  await migrateOrders('20261124000000_nina_servicio_admin.sql');
  await save('13.50');
  const items = quantity => JSON.stringify([{ dish_id: dish, quantity }]);
  const oldPickup = await rpc('submit_pickup_order', [randomUUID(), 'Histórico', items(1)], 'admin');
  const move = (order, action, version, actor = 'waiter') => rpc('transition_order', [order, action, version], actor);
  const prepare = async order => {
    await move(order, 'start', 0, 'kitchen');
    await move(order, 'ready', 1, 'kitchen');
  };
  await prepare(oldPickup);
  await move(oldPickup, 'deliver', 2);
  await migrateOrders('20261125000000_nina_stock_ventas.sql');

  const product = async () => (await owner('select stock_quantity,stock_version from public.dishes where id=$1', [dish])).rows[0];
  const adjust = async (quantity, actor = 'admin') => rpc('adjust_dish_stock',
    [dish, quantity, (await product()).stock_version, 'Conteo físico'], actor);
  const pickup = (reference, quantity = 1) => rpc('submit_pickup_order', [randomUUID(), reference, items(quantity), null]);
  const payPickup = (id, actor = 'waiter') => rpc('register_pickup_payment', [id], actor);
  const report = (start, end = start, actor = 'admin') => rpc('sales_report', [start, end, 0], actor);
  let pickupPaidBefore, pickupPaidAfter, paidTable;

  await t.test('descuenta una vez, agrega cantidades por producto y repone solo antes de preparar', async () => {
    assert.equal((await product()).stock_quantity, null);
    await rejects(adjust(1, 'waiter'));
    await adjust(2);
    const request = randomUUID();
    const duplicatedLines = JSON.stringify([{ dish_id: dish, quantity: 1 }, { dish_id: dish, quantity: 1 }]);
    const args = [request, 'Reserva', duplicatedLines, 'Frágil'];
    const first = await rpc('submit_pickup_order', args);
    assert.equal(await rpc('submit_pickup_order', args), first);
    assert.equal((await product()).stock_quantity, 0);
    await rejects(pickup('Sin stock'), /Hamburguesa.*Disponibles: 0/);
    assert.equal((await owner("select count(*)::int as n from public.orders where pickup_reference = 'Sin stock'")).rows[0].n, 0);
    await move(first, 'cancel', 0);
    await move(first, 'cancel', 0);
    assert.equal((await product()).stock_quantity, 2);
    const inKitchen = await pickup('Cocina');
    await move(inKitchen, 'start', 0, 'kitchen');
    await move(inKitchen, 'cancel', 1);
    assert.equal((await product()).stock_quantity, 1);
    await rejects(rpc('adjust_dish_stock', [dish, 8, 0, 'Intento antiguo'], 'admin'), /El stock cambió/);
    const audit = await owner('select kind from kds_private.stock_movements order by id');
    assert.deepEqual(audit.rows.map(row => row.kind), ['adjustment', 'submission', 'cancellation', 'submission']);
    await adjust(null);
  });

  await t.test('cobro único antes o después de entregar y acceso a retiros pendientes', async () => {
    await rejects(payPickup(oldPickup), /no está disponible/);
    pickupPaidBefore = await pickup('Anticipado');
    await rejects(payPickup(pickupPaidBefore, 'kitchen'));
    assert.equal(await rpc('find_pickup_payment', [pickupPaidBefore]), null);
    const paid = await payPickup(pickupPaidBefore);
    assert.equal(Number(paid.total), 13.5);
    await rejects(move(pickupPaidBefore, 'cancel', 0), /ya cobrado/);
    await prepare(pickupPaidBefore);
    await move(pickupPaidBefore, 'deliver', 2);
    assert.deepEqual(await payPickup(pickupPaidBefore, 'otherWaiter'), paid);
    assert.deepEqual(await rpc('find_pickup_payment', [pickupPaidBefore], 'otherWaiter'), paid);
    await rejects(rpc('find_pickup_payment', [pickupPaidBefore], 'kitchen'));

    pickupPaidAfter = await pickup('Al retirar');
    await prepare(pickupPaidAfter);
    await move(pickupPaidAfter, 'deliver', 2);
    await as('otherWaiter');
    assert.equal((await db.query('select id from public.orders where id = $1', [pickupPaidAfter])).rows[0].id, pickupPaidAfter);
    await payPickup(pickupPaidAfter, 'otherWaiter');
  });

  await t.test('las notas para empacar conservan una misma cuenta y los precios históricos', async () => {
    const submit = note => rpc('submit_order', [randomUUID(), table, items(1), null, note]);
    const mixed = await submit('Empacar una hamburguesa de esta comanda');
    const packageOnly = await submit('Empacar para llevar');
    assert.equal((await owner('select note from public.orders where id=$1', [mixed])).rows[0].note,
      'Empacar una hamburguesa de esta comanda');
    const sameBill = await owner('select count(distinct bill_id)::int as n from public.orders where id in ($1,$2)', [mixed, packageOnly]);
    assert.equal(sameBill.rows[0].n, 1);
    await save('20.00');
    await prepare(mixed);
    await move(mixed, 'reopen', 2, 'kitchen');
    await move(mixed, 'ready', 3, 'kitchen');
    await move(mixed, 'deliver', 4);
    await prepare(packageOnly);
    await move(packageOnly, 'deliver', 2);
    await owner("update public.orders set created_at = '2026-11-26 06:00:00+00' where id in ($1,$2)", [mixed, packageOnly]);
    const current = await account();
    const bill = current.bills[0];
    paidTable = await rpc('pay_and_release_table', [bill.id, current.visit_id, bill.version]);
    assert.equal(Number(paidTable.total), 27);

    const freeDish = await rpc('save_menu_item', [null, 'Cortesía', true, 'Especiales', '0.00'], 'admin');
    const freeOrder = await rpc('submit_pickup_order', [randomUUID(), 'Cortesía', JSON.stringify([{ dish_id: freeDish, quantity: 1 }]), null]);
    assert.equal(Number((await payPickup(freeOrder)).total), 0);

    await owner("update public.orders set pickup_paid_at = '2026-11-26 04:59:59+00' where id=$1", [pickupPaidBefore]);
    await owner("update public.orders set pickup_paid_at = '2026-11-26 05:00:00+00' where id in ($1,$2)", [pickupPaidAfter, freeOrder]);
    await owner("update public.table_bills set paid_at = '2026-11-26 05:00:01+00' where id=$1", [paidTable.id]);
    await owner("update kds_private.order_transition_events set created_at = case when previous_version = 1 then '2026-11-26 06:25:00+00'::timestamptz else '2026-11-26 06:40:00+00'::timestamptz end where order_id=$1 and action='ready'", [mixed]);
    await owner("update kds_private.order_transition_events set created_at = '2026-11-26 06:35:00+00' where order_id=$1 and action='ready'", [packageOnly]);
    // Mantiene el resto del historial fuera de esta cohorte de preparación.
    await owner("update public.orders set created_at = '2026-10-01 06:00:00+00' where id not in ($1,$2)", [mixed, packageOnly]);

    await rejects(report('2026-11-26', '2026-11-26', 'waiter'));
    await rejects(report('2026-11-26', '2026-11-26', 'anon'));
    assert.equal((await report('2026-11-25')).summary.total, 13.5);
    const sales = await report('2026-11-26');
    assert.deepEqual(sales.summary, { total: 40.5, count: 3, average_ticket: 20.25, table_total: 27, pickup_total: 13.5 });
    assert.deepEqual(sales.preparation, { count: 2, average_seconds: 1800, on_time_pct: 50 });
    assert.equal(sales.top_units[0].units, 3);
    assert.equal(sales.top_amount[0].total, 40.5);
    assert.equal(sales.receipts.find(receipt => receipt.channel === 'table').items[0].unit_price, 13.5);
    assert.equal(sales.days[0].day, '2026-11-26');
  });
});
