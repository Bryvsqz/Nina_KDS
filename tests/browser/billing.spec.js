import { test, expect } from '@playwright/test';

const tableId = '11111111-1111-4111-8111-111111111111';
const visitId = '22222222-2222-4222-8222-222222222222';
const dishId = '33333333-3333-4333-8333-333333333333';
const billId = '44444444-4444-4444-8444-444444444444';
const userId = '55555555-5555-4555-8555-555555555555';
const secondTableId = '66666666-6666-4666-8666-666666666666';
const secondBillId = '77777777-7777-4777-8777-777777777777';
const firstOrderId = '88888888-8888-4888-8888-888888888888';
const secondOrderId = '99999999-9999-4999-8999-999999999999';
const thirdOrderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const secondVisitId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const menuItem = { id: dishId, name: 'Hamburguesa', available: true, category: 'Platos' };
const activeStatuses = ['Pendiente', 'En preparación', 'Lista'];

function orderRow(id, status, {
  table = tableId, note = '', generalNote = null, reference = null, quantity = 3,
  createdAt = new Date().toISOString(), price = '10.50',
} = {}) {
  return {
    id, status, note: generalNote, version: 0, created_at: createdAt, submitted_by: userId,
    completed_at: status === 'Entregada' ? new Date().toISOString() : null,
    cancelled_at: status === 'Cancelada' ? new Date().toISOString() : null,
    table_id: reference ? null : table, table_name: reference ? null : table === tableId ? 'Mesa 1' : 'Mesa 2',
    order_type: reference ? 'pickup' : 'table', pickup_reference: reference,
    pickup_tracks_payment: Boolean(reference), pickup_paid_at: null,
    bill_id: reference ? null : billId, bill: reference ? null : { status: 'open' },
    order_items: [{ id: `line-${id}`, dish_name: menuItem.name, quantity, note, unit_price: price }],
  };
}

async function mockBackend(page, {
  role = 'waiter', enabled = true, price = '10.50', total = '31.50',
  payment = 'success', submission = 'success', pickup = 'success', pickupPayment = 'success', orders = [], stock = null,
} = {}) {
  const state = {
    enabled, price, total, occupied: true, visitId, billId, version: 4, lastReleasedAt: null,
    paymentCalls: [], paidBills: new Map(), submissions: [], confirmedSubmissions: new Map(),
    savedPrices: [], stock, stockVersion: 0, stockChanges: [], pickupPayments: [], salesFilters: [], transitions: [], orders,
  };
  const activeOrdersFor = id => state.orders.filter(order => order.table_id === id && activeStatuses.includes(order.status));
  const items = () => [{
    id: 'account-line', order_id: firstOrderId, dish_name: menuItem.name, quantity: 3,
    ordered_quantity: 3, unit_price: state.price ?? '10.50', subtotal: state.total, note: '', cancelled: false,
  }];
  const bill = () => ({
    id: state.billId, status: 'open', version: state.version, total: state.total,
    has_pending: activeOrdersFor(tableId).length > 0, items: items(),
  });
  const tables = () => {
    const mainQueue = activeOrdersFor(tableId);
    const secondQueue = activeOrdersFor(secondTableId);
    return [{
      id: tableId, name: 'Mesa 1', zone: 'Salón', capacity: 4,
      occupied: state.occupied, visit_id: state.occupied ? state.visitId : null,
      last_released_at: state.lastReleasedAt,
      service_status: mainQueue.some(order => order.status === 'Lista') ? 'ready'
        : mainQueue.length > 0 ? 'pending' : state.occupied ? 'attended' : 'free',
    }, {
      id: secondTableId, name: 'Mesa 2', occupied: secondQueue.length > 0,
      service_status: secondQueue.some(order => order.status === 'Lista') ? 'ready' : secondQueue.length ? 'pending' : 'free',
    }];
  };
  await page.route('http://127.0.0.1:54321/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const body = route.request().postDataJSON();
    let data;
    if (path.includes('/auth/v1/token')) {
      const claims = Buffer.from(JSON.stringify({
        sub: userId, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600,
      })).toString('base64url');
      data = {
        access_token: `eyJhbGciOiJIUzI1NiJ9.${claims}.local-test-signature`, refresh_token: 'local-test-refresh',
        token_type: 'bearer', expires_in: 3600, user: {
          id: userId, email: 'prueba@example.com', app_metadata: { provider: 'email' }, user_metadata: {},
        },
      };
    } else if (path.endsWith('/profiles')) data = [{ role }];
    else if (path.endsWith('/restaurant_tables') || path.endsWith('/rpc/get_service_tables')) data = tables();
    else if (path.endsWith('/dishes')) data = [{
      ...menuItem, price: state.price, stock_quantity: state.stock, stock_version: state.stockVersion,
    }];
    else if (path.endsWith('/orders')) {
      const kitchen = role === 'kitchen' || url.searchParams.get('or')?.includes('Cancelada');
      data = state.orders.filter(order => activeStatuses.includes(order.status) || (kitchen
        ? order.status === 'Cancelada'
        : order.status === 'Entregada' && (order.order_type === 'table'
          || (order.pickup_tracks_payment && !order.pickup_paid_at))));
      if (url.searchParams.get('order_type') === 'eq.pickup') data = data.filter(order => order.order_type === 'pickup');
    } else if (path.endsWith('/rpc/get_billing_status')) {
      data = { enabled: state.enabled, unpriced_count: state.price === null ? 1 : 0 };
    } else if (path.endsWith('/rpc/get_table_account')) {
      data = {
        table_id: tableId, table_name: 'Mesa 1', enabled: state.enabled,
        visit_id: state.occupied ? state.visitId : null, total_due: state.occupied ? state.total : '0',
        total_paid: '0', bills: state.occupied ? [bill()] : [],
      };
    } else if (path.endsWith('/table_bills')) {
      const id = url.searchParams.get('id')?.slice(3);
      const receipt = state.paidBills.get(id);
      data = receipt ? [receipt] : [{ id: state.billId, status: 'open', visit_id: state.visitId, visit: { closed_at: null } }];
    } else if (path.endsWith('/rpc/pay_and_release_table')) {
      state.paymentCalls.push(body);
      const priorPayment = state.paidBills.get(body.p_bill_id);
      if (payment === 'stale' && !priorPayment) {
        state.total = '42.00';
        state.version += 1;
        await route.fulfill({ status: 409, json: { code: 'KD001', message: 'La cuenta cambió. Revisa el detalle actualizado.' } });
        return;
      }
      const now = new Date().toISOString();
      data = priorPayment ?? {
        id: state.billId, status: 'paid', total: state.total, visit_id: state.visitId,
        paid_at: now, visit: { closed_at: now },
      };
      if (!priorPayment) {
        state.paidBills.set(data.id, data);
        state.lastReleasedAt = now;
        state.occupied = false;
        for (const order of state.orders) {
          if (order.bill_id === data.id) order.bill.status = 'paid';
        }
      }
      if (payment === 'lost') { await route.abort('failed'); return; }
    } else if (path.endsWith('/rpc/transition_order')) {
      const order = state.orders.find(record => record.id === body.p_order_id);
      state.transitions.push(body);
      if (order.version !== body.p_expected_version) {
        await route.fulfill({ status: 409, json: { code: 'KD001', message: 'La comanda cambió.' } });
        return;
      }
      const next = { start: 'En preparación', ready: 'Lista', reopen: 'En preparación', deliver: 'Entregada', undo_delivery: 'Lista', cancel: 'Cancelada' };
      order.status = next[body.p_action];
      order.version += 1;
      order.completed_at = order.status === 'Entregada' ? new Date().toISOString() : null;
      order.cancelled_at = order.status === 'Cancelada' ? new Date().toISOString() : null;
      data = { id: order.id, status: order.status, version: order.version, completed_at: order.completed_at };
    } else if (path.endsWith('/rpc/submit_order') || path.endsWith('/rpc/submit_pickup_order')) {
      state.submissions.push(body);
      const forPickup = path.endsWith('/rpc/submit_pickup_order');
      if (forPickup && pickup === 'retry' && state.submissions.length === 1) { await route.abort('failed'); return; }
      if (!forPickup && submission === 'stale') {
        await route.fulfill({ status: 409, json: {
          code: 'KD002', message: 'La mesa fue liberada desde que la seleccionaste. Vuelve a seleccionar la mesa antes de enviar',
        } });
        return;
      }
      if (!forPickup && submission === 'stock') {
        state.stock = 0;
        await route.fulfill({ status: 409, json: {
          code: 'KD004', message: 'Stock insuficiente para Hamburguesa. Disponibles: 0',
        } });
        return;
      }
      const id = state.orders.some(order => order.id === thirdOrderId) ? body.p_request_id : thirdOrderId;
      const order = orderRow(id, 'Pendiente', {
        reference: body.p_pickup_reference, generalNote: body.p_note, note: body.p_items[0].note,
        quantity: body.p_items[0].quantity, price: state.price,
      });
      if (!forPickup) {
        if (!state.occupied) {
          state.visitId = secondVisitId;
          state.billId = secondBillId;
          state.occupied = true;
        }
        state.total = state.price;
        state.version += 1;
        order.bill_id = state.billId;
      }
      state.orders.push(order);
      state.confirmedSubmissions.set(body.p_request_id, order.id);
      data = order.id;
    } else if (path.endsWith('/rpc/find_submitted_order')) {
      data = state.confirmedSubmissions.get(body.p_request_id) ?? null;
    } else if (path.endsWith('/rpc/register_pickup_payment')) {
      state.pickupPayments.push(body.p_order_id);
      const order = state.orders.find(record => record.id === body.p_order_id);
      order.pickup_paid_at ??= new Date().toISOString();
      data = { id: order.id, paid_at: order.pickup_paid_at };
      if (pickupPayment === 'lost' && order.status === 'Entregada') { await route.abort('failed'); return; }
    } else if (path.endsWith('/rpc/find_pickup_payment')) {
      const order = state.orders.find(record => record.id === body.p_order_id);
      data = order?.pickup_paid_at ? { id: order.id, paid_at: order.pickup_paid_at } : null;
    } else if (path.endsWith('/rpc/adjust_dish_stock')) {
      state.stockChanges.push(body);
      state.stock = body.p_quantity;
      state.stockVersion += 1;
      data = { quantity: state.stock, version: state.stockVersion };
    } else if (path.endsWith('/rpc/sales_report')) {
      state.salesFilters.push(body);
      data = {
        summary: { total: 31.5, count: 1, average_ticket: 31.5, table_total: 0, pickup_total: 31.5 },
        preparation: { count: 2, average_seconds: 1515, on_time_pct: 50 },
        days: [{ day: body.p_from, count: 1, total: 31.5 }],
        receipts: [{
          id: firstOrderId, channel: 'pickup', reference: 'Rosa', paid_at: '2026-11-24T18:00:00.000Z',
          total: 31.5, items: [{ id: dishId, name: 'Hamburguesa', quantity: 3, unit_price: 10.5, total: 31.5 }],
        }],
        top_units: [{ dish_id: dishId, name: 'Hamburguesa', units: 3, total: 31.5 }],
        top_amount: [{ dish_id: dishId, name: 'Hamburguesa', units: 3, total: 31.5 }],
      };
    } else if (path.endsWith('/rpc/save_menu_item')) {
      state.savedPrices.push(body.p_price);
      state.price = body.p_price;
      data = dishId;
    } else if (path.endsWith('/rpc/enable_table_billing')) {
      state.enabled = true;
      data = null;
    } else throw new Error(`Unexpected local test request: ${path}`);
    await route.fulfill({ json: data });
  });
  await page.goto('/');
  await page.getByLabel('Correo').fill('prueba@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('local-test-password');
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  if (role === 'waiter') await expect(page.getByRole('heading', { name: 'Mesas', exact: true })).toBeVisible();
  return state;
}

async function openAccount(page) {
  const options = page.getByRole('button', { name: 'Opciones de despacho', expanded: false });
  if (await options.isVisible()) await options.click();
  await page.getByRole('button', { name: 'Cuenta de Mesa 1', exact: true }).click();
  return page.getByRole('dialog', { name: 'Cuenta de la mesa' });
}

async function confirmPay(page, dialog, label = 'Cobrar y liberar') {
  page.once('dialog', confirmation => confirmation.accept());
  await dialog.getByRole('button', { name: label, exact: true }).click();
}

test('móvil: diálogo con foco, importe visible y mesa libre al cobrar', async ({ page }) => {
  const state = await mockBackend(page);
  const opener = page.getByRole('button', { name: 'Cuenta de Mesa 1', exact: true });
  let dialog = await openAccount(page);
  await expect(dialog.getByRole('button', { name: 'Cerrar cuenta' })).toBeFocused();
  await expect(dialog.locator('.bill-total')).toContainText('31.50');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();

  dialog = await openAccount(page);
  await confirmPay(page, dialog);
  await expect(dialog.getByText('Pago registrado. Mesa liberada.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cerrar cuenta' }).click();
  const firstTable = page.locator('.table-card').filter({ has: page.getByRole('heading', { name: 'Mesa 1', exact: true }) });
  await expect(firstTable.getByText('Libre', { exact: true })).toBeVisible();
  expect(state.paymentCalls).toEqual([{ p_bill_id: billId, p_visit_id: visitId, p_expected_version: 4 }]);
});

test('desconexión bloquea el cobro hasta comprobar la cuenta actualizada', async ({ page, context }) => {
  await mockBackend(page);
  const dialog = await openAccount(page);
  const pay = dialog.getByRole('button', { name: 'Cobrar y liberar' });
  await expect(pay).toBeEnabled();
  await context.setOffline(true);
  await expect(dialog.getByText(/La cuenta puede estar desactualizada/)).toBeVisible();
  await expect(pay).toBeDisabled();
  await context.setOffline(false);
  await expect(pay).toBeEnabled();
});

test('una versión desactualizada refresca el importe antes de volver a cobrar', async ({ page }) => {
  await mockBackend(page, { payment: 'stale' });
  const dialog = await openAccount(page);
  await confirmPay(page, dialog);
  await expect(dialog.getByRole('alert')).toContainText('La cuenta cambió');
  await expect(dialog.locator('.bill-total')).toContainText('42.00');
});

test('la pérdida de respuesta del cobro se resuelve consultando la cuenta y visita originales', async ({ page }) => {
  const state = await mockBackend(page, { payment: 'lost' });
  const dialog = await openAccount(page);
  await confirmPay(page, dialog);
  await expect(dialog.getByText('Pago registrado. Mesa liberada.')).toBeVisible();
  expect(state.paymentCalls).toHaveLength(1);
  expect(state.occupied).toBe(false);
});

test('importe cero permite cerrar y liberar sin cobro', async ({ page }) => {
  const state = await mockBackend(page, { total: '0.00' });
  const dialog = await openAccount(page);
  await confirmPay(page, dialog, 'Cerrar sin cobro');
  await expect(dialog.getByText('Cuenta cerrada sin cobro. Mesa liberada.')).toBeVisible();
  expect(state.occupied).toBe(false);
});

test('despacho filtra por mesa y permite entregar y corregir una comanda completa', async ({ page }) => {
  const state = await mockBackend(page, { orders: [
    orderRow(firstOrderId, 'Lista', { note: 'Sin cebolla y con ensalada aparte' }),
    orderRow(secondOrderId, 'En preparación'),
    orderRow(thirdOrderId, 'Lista', { table: secondTableId }),
  ] });
  await page.getByRole('button', { name: 'Despacho de Mesa 1' }).click();
  const first = page.getByRole('article', { name: /Comanda 88888888/ });
  const second = page.getByRole('article', { name: /Comanda 99999999/ });
  await expect(first.getByText('Sin cebolla y con ensalada aparte')).toBeVisible();
  await expect(second.getByRole('button', { name: /Entregar comanda/ })).toHaveCount(0);
  await expect(page.getByRole('article', { name: /Comanda aaaaaaaa/ })).toHaveCount(0);
  await first.getByRole('button', { name: /Entregar comanda/ }).click();
  await expect(page.getByText('Comanda entregada.')).toBeVisible();
  await expect(second.getByText('En preparación', { exact: true })).toBeVisible();
  expect(state.transitions).toEqual([{ p_order_id: firstOrderId, p_action: 'deliver', p_expected_version: 0 }]);
  await page.getByText('Entregas (1)').click();
  await first.getByRole('button', { name: 'Corregir entrega' }).click();
  await expect(first.getByRole('button', { name: /Entregar comanda/ })).toBeVisible();
  expect(state.transitions[1]).toEqual({ p_order_id: firstOrderId, p_action: 'undo_delivery', p_expected_version: 1 });
  const destination = page.getByRole('combobox', { name: 'Destino', exact: true });
  await page.getByRole('button', { name: 'Opciones de despacho' }).click();
  await destination.selectOption('all');
  await expect(page.getByRole('article', { name: /Comanda aaaaaaaa/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByText(/Mostrando comandas de/)).toBeVisible();
  await page.getByRole('button', { name: 'Opciones de despacho' }).click();
  await expect(destination).toHaveValue(tableId);
  await expect(page.getByRole('article', { name: /Comanda aaaaaaaa/ })).toHaveCount(0);
});

test('tablet: cocina prepara la comanda completa y mantiene visibles indicaciones y cancelaciones', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 960 });
  const state = await mockBackend(page, { role: 'kitchen', orders: [
    orderRow(firstOrderId, 'Pendiente', { note: 'Sin cebolla y con ensalada aparte' }),
    orderRow(secondOrderId, 'Pendiente', { table: secondTableId }),
    orderRow(thirdOrderId, 'Cancelada'),
  ] });
  const first = page.getByRole('article', { name: /Comanda 88888888/ });
  await expect(page.getByRole('button', { name: 'Activar timbre' })).toBeVisible();
  await expect(page.getByText('Cola de cocina en tiempo real')).toHaveCount(0);
  const second = page.getByRole('article', { name: /Comanda 99999999/ });
  await expect(first.getByText('Sin cebolla y con ensalada aparte')).toBeVisible();
  const firstCard = await first.boundingBox();
  const secondCard = await second.boundingBox();
  expect(firstCard.x).toBe(secondCard.x);
  expect(firstCard.y + firstCard.height).toBeLessThan(secondCard.y);
  expect(await page.locator('#root').evaluate(root => root.getBoundingClientRect().width)).toBe(448);
  await expect(page.getByText(/Comanda cancelada/)).toBeVisible();
  await first.getByRole('button', { name: 'Iniciar preparación' }).click();
  await first.getByRole('button', { name: 'Marcar comanda lista' }).click();
  await expect(first.getByRole('button', { name: 'Volver a preparación' })).toBeVisible();
  await expect(second.getByRole('button', { name: 'Iniciar preparación' })).toBeVisible();
  expect(state.transitions).toEqual([
    { p_order_id: firstOrderId, p_action: 'start', p_expected_version: 0 },
    { p_order_id: firstOrderId, p_action: 'ready', p_expected_version: 1 },
  ]);
});

test('el mesero retoma un envío para llevar tras recargar, con destino e intento originales', async ({ page }) => {
  const state = await mockBackend(page, { pickup: 'retry' });
  await page.getByRole('button', { name: 'Nueva comanda', exact: true }).click();
  await page.getByRole('button', { name: 'Para llevar', exact: true }).click();
  const reference = page.getByLabel('Nombre o alias para el retiro');
  await reference.fill('Rosa');
  await page.getByRole('button', { name: 'Agregar Hamburguesa' }).click();
  const generalNote = page.getByLabel(/Nota de la comanda/);
  await generalNote.fill('Empacar en dos bolsas');
  await page.getByRole('button', { name: 'Enviar pedido', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reintentar envío' })).toBeVisible();
  await page.reload();
  await expect(reference).toHaveValue('Rosa');
  await expect(reference).toBeDisabled();
  await expect(generalNote).toHaveValue('Empacar en dos bolsas');
  await expect(generalNote).toBeDisabled();
  await expect(page.locator('.draft-line')).toContainText('Hamburguesa');
  await page.getByRole('button', { name: 'Reintentar envío' }).click();
  await expect(page.getByRole('heading', { name: 'Despacho', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: /Rosa/ })).toBeVisible();
  await expect(page.getByText('Empacar en dos bolsas')).toBeVisible();
  expect(state.submissions).toHaveLength(2);
  expect(state.submissions[1]).toEqual(state.submissions[0]);
  expect(state.submissions[0].p_pickup_reference).toBe('Rosa');
  expect(state.submissions[0].p_note).toBe('Empacar en dos bolsas');
  expect(state.submissions[0].p_items[0].note).toBeUndefined();
  expect(state.orders).toHaveLength(1);
});

test('una visita liberada conserva los platos del borrador y exige volver a elegir mesa', async ({ page }) => {
  await mockBackend(page, { submission: 'stale' });
  await page.getByRole('button', { name: 'Despacho de Mesa 1' }).click();
  await page.getByRole('button', { name: 'Opciones de despacho' }).click();
  await page.getByRole('button', { name: 'Nuevo pedido para esta mesa' }).click();
  await page.getByRole('button', { name: 'Agregar Hamburguesa', exact: true }).click();
  await page.getByRole('button', { name: 'Enviar comanda', exact: true }).click();
  await expect(page.getByText(/Vuelve a seleccionar la mesa/).first()).toBeVisible();
  const tableSelector = page.getByRole('group', { name: 'Mesa activa' });
  await expect(tableSelector.getByRole('button', { pressed: true })).toHaveCount(0);
  await expect(tableSelector).toBeFocused();
  await expect(page.locator('.draft-line')).toContainText('Hamburguesa');
});

test('un borrador anterior reúne indicaciones y conserva platos y nota si se agota el stock', async ({ page }) => {
  await page.addInitScript(({ userId, tableId, dishId }) => {
    const key = `kds:draft:${userId}:table`;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({
      table: tableId, lines: [{ id: 'old-line', dishId, quantity: 1, name: 'Hamburguesa', note: 'Empacar sin cebolla' }],
    }));
  }, { userId, tableId, dishId });
  const state = await mockBackend(page, { submission: 'stock', stock: 1 });
  await page.getByRole('button', { name: 'Nueva comanda' }).click();
  const note = page.getByLabel(/Nota de la comanda/);
  await expect(note).toHaveValue('Hamburguesa: Empacar sin cebolla');
  await expect(page.locator('textarea:visible')).toHaveCount(1);
  await page.getByRole('button', { name: 'Enviar comanda', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Stock insuficiente para Hamburguesa. Disponibles: 0');
  await expect(note).toBeEnabled();
  await expect(note).toHaveValue('Hamburguesa: Empacar sin cebolla');
  await expect(page.locator('.draft-total')).toContainText('1 plato seleccionado');
  expect(state.submissions[0].p_items[0]).toEqual({ dish_id: dishId, quantity: 1 });
});

test('un nuevo consumo abre otra visita después del cobro', async ({ page }) => {
  const state = await mockBackend(page);
  const dialog = await openAccount(page);
  await confirmPay(page, dialog);
  await expect(dialog.getByText('Pago registrado. Mesa liberada.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cerrar cuenta' }).click();
  await page.getByRole('button', { name: 'Despacho de Mesa 1' }).click();
  await page.getByRole('button', { name: 'Opciones de despacho' }).click();
  await page.getByRole('button', { name: 'Nuevo pedido para esta mesa' }).click();
  await page.getByRole('button', { name: 'Agregar Hamburguesa', exact: true }).click();
  await expect(page.locator('.draft-total')).toContainText('10.50');
  await page.getByRole('button', { name: 'Enviar comanda', exact: true }).click();
  await expect(page.getByRole('article', { name: /Comanda aaaaaaaa/ })).toBeVisible();
  await openAccount(page);
  await expect(dialog.locator('.bill-total')).toContainText('10.50');
  await expect(dialog.getByRole('button', { name: 'Cobrar y liberar' })).toBeDisabled();
  expect(state.paidBills.get(billId).total).toBe('31.50');
  expect(state.visitId).toBe(secondVisitId);
});

test('el administrador comparte salón, comanda, cocina, despacho y cobro', async ({ page }) => {
  const state = await mockBackend(page, { role: 'admin' });
  await page.getByRole('button', { name: 'Mesas', exact: true }).click();
  const dialog = await openAccount(page);
  await expect(dialog.locator('.bill-total')).toContainText('31.50');
  await confirmPay(page, dialog);
  await expect(dialog.getByText('Pago registrado. Mesa liberada.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cerrar cuenta' }).click();
  await page.getByRole('button', { name: 'Nueva comanda' }).click();
  const tableSelector = page.getByRole('group', { name: 'Mesa activa' });
  await tableSelector.getByRole('button', { name: 'Mesa 1' }).click();
  await page.getByRole('button', { name: 'Agregar Hamburguesa' }).click();
  await page.getByRole('button', { name: 'Enviar comanda' }).click();
  await expect(page.getByRole('heading', { name: 'Despacho', exact: true })).toBeVisible();
  expect(state.submissions[0].p_table_id).toBe(tableId);
  await page.getByRole('button', { name: 'Cocina', exact: true }).click();
  await page.getByRole('button', { name: 'Iniciar preparación' }).click();
  await page.getByRole('button', { name: 'Marcar comanda lista' }).click();
  await page.getByRole('button', { name: 'Despacho', exact: true }).click();
  await page.getByRole('button', { name: /Entregar comanda/ }).click();
  await expect(page.getByText('Comanda entregada.')).toBeVisible();
  await page.getByRole('button', { name: 'Nueva comanda' }).click();
  await page.getByRole('button', { name: 'Para llevar' }).click();
  await page.getByLabel('Nombre o alias para el retiro').fill('Alex');
  await page.getByRole('button', { name: 'Agregar Hamburguesa' }).click();
  await page.getByRole('button', { name: 'Enviar pedido' }).click();
  await expect(page.getByRole('heading', { name: 'Despacho', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: /Alex/ })).toBeVisible();
  expect(state.submissions[1].p_pickup_reference).toBe('Alex');
});

test('menú: sin precio, validación local y guardado en cero', async ({ page }) => {
  const state = await mockBackend(page, { role: 'admin', enabled: false, price: null });
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await page.getByRole('button', { name: 'Editar menú', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cuentas de mesa' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Editar Hamburguesa', exact: true }).click();
  const price = page.getByRole('textbox', { name: 'Precio de Hamburguesa', exact: true });
  await expect(price).toHaveAttribute('placeholder', 'Sin precio');
  await price.fill('1.234');
  await expect(price).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Guardar cambios de Hamburguesa', exact: true })).toBeDisabled();
  await expect(page.getByText('Tienes cambios del menú sin guardar.')).toBeVisible();
  await price.fill('0');
  await page.getByRole('button', { name: 'Guardar cambios de Hamburguesa', exact: true }).click();
  await expect(page.getByText('Cambios guardados.')).toBeVisible();
  expect(state.savedPrices).toEqual(['0.00']);
});

test('Nina avisa al mesero cuando una comanda queda lista y respeta el silencio', async ({ page }) => {
  await page.addInitScript(() => {
    window.playedBells = 0;
    window.AudioContext = class {
      state = 'suspended';
      resume() { this.state = 'running'; return Promise.resolve(); }
      suspend() { this.state = 'suspended'; return Promise.resolve(); }
      close() { return Promise.resolve(); }
      decodeAudioData() { return Promise.resolve({ duration: 0.1 }); }
      createBufferSource() { return { connect() {}, disconnect() {}, stop() {}, start() { window.playedBells += 1; } }; }
    };
  });
  const state = await mockBackend(page, { orders: [orderRow(firstOrderId, 'En preparación')] });
  await expect(page).toHaveTitle('Nina KDS');
  await page.getByRole('button', { name: 'Despacho', exact: true }).click();
  const ticket = page.getByRole('article', { name: /Comanda 88888888/ });
  await expect(ticket.getByText('En preparación', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Activar timbre' }).click();
  await expect(page.getByRole('button', { name: 'Silenciar timbre' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.playedBells)).toBe(0);
  Object.assign(state.orders[0], { status: 'Lista', version: 2 });
  await expect.poll(() => page.evaluate(() => window.playedBells)).toBe(1);
  await page.getByRole('button', { name: 'Silenciar timbre' }).click();
  await expect(page.getByRole('button', { name: 'Activar timbre' })).toHaveAttribute('aria-pressed', 'false');
  Object.assign(state.orders[0], { status: 'En preparación', version: 3 });
  await expect(ticket.getByText('En preparación', { exact: true })).toBeVisible();
  Object.assign(state.orders[0], { status: 'Lista', version: 4 });
  await expect(ticket.getByText('Listo para servir')).toBeVisible();
  expect(await page.evaluate(() => window.playedBells)).toBe(1);
});

test('cocina identifica una demora, la retira al quedar lista y la vuelve a mostrar al reabrir', async ({ page }) => {
  await mockBackend(page, { role: 'kitchen', orders: [
    orderRow(firstOrderId, 'En preparación', { createdAt: new Date(Date.now() - 3601000).toISOString() }),
  ] });
  const ticket = page.getByRole('article', { name: /Comanda 88888888/ });
  await expect(ticket.getByText('Demorada')).toBeVisible();
  await expect(ticket.getByText(/60m \d{2}s/)).toBeVisible();
  await expect(page.getByText('Online', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Espera promedio')).toBeVisible();
  await ticket.getByRole('button', { name: 'Marcar comanda lista' }).click();
  await expect(ticket.getByText('Demorada')).toHaveCount(0);
  await ticket.getByRole('button', { name: 'Volver a preparación' }).click();
  await expect(ticket.getByText('Demorada')).toBeVisible();
});

test('el mesero cobra antes de entregar y confirma un cobro posterior cuya respuesta se pierde', async ({ page }) => {
  await page.clock.install();
  const state = await mockBackend(page, { pickupPayment: 'lost', orders: [
    orderRow(firstOrderId, 'Pendiente', { reference: 'Rosa' }),
    orderRow(secondOrderId, 'Lista', { reference: 'Alex' }),
  ] });
  await expect(page.getByRole('navigation').getByText('Comanda', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Despacho', exact: true }).click();
  const rosa = page.getByRole('article', { name: /Rosa/ });
  await expect(rosa.getByRole('button', { name: 'Cancelar comanda' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await rosa.getByRole('button', { name: /Registrar pago/ }).click();
  await expect(rosa.getByText('Pago registrado', { exact: true })).toBeVisible();
  await expect(rosa.getByRole('button', { name: 'Cancelar comanda' })).toHaveCount(0);
  const alex = page.getByRole('article', { name: /Alex/ });
  page.once('dialog', dialog => dialog.accept());
  await alex.getByRole('button', { name: /Confirmar retiro/ }).click();
  const unpaid = page.getByRole('region', { name: 'Por cobrar (1)' });
  await expect(unpaid.getByRole('article', { name: /Alex/ })).toBeVisible();
  const stoppedTime = unpaid.locator('time');
  const elapsedAtDelivery = await stoppedTime.innerText();
  await page.clock.fastForward(2000);
  await expect(stoppedTime).toHaveText(elapsedAtDelivery);
  page.once('dialog', dialog => dialog.accept());
  await unpaid.getByRole('button', { name: /Registrar pago/ }).click();
  await expect(page.getByText('Pago del retiro registrado.')).toBeVisible();
  await expect(unpaid).toHaveCount(0);
  expect(state.pickupPayments).toEqual([firstOrderId, secondOrderId]);
});

test('administración configura stock y consulta el detalle de ventas por rango', async ({ page }) => {
  const state = await mockBackend(page, { role: 'admin' });
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await page.getByRole('button', { name: 'Editar menú', exact: true }).click();
  await page.getByRole('button', { name: 'Editar Hamburguesa', exact: true }).click();
  const stock = page.getByRole('textbox', { name: 'Stock disponible de Hamburguesa' });
  await expect(stock).toHaveAttribute('placeholder', 'Sin control de stock');
  await stock.fill('0');
  await page.getByRole('textbox', { name: 'Motivo del ajuste de Hamburguesa' }).fill('Conteo de cierre');
  await page.getByRole('button', { name: 'Guardar stock de Hamburguesa' }).click();
  await expect(page.getByText('Agotado · 0 unidades')).toBeVisible();
  expect(state.stockChanges).toEqual([{
    p_dish_id: dishId, p_quantity: 0, p_expected_version: 0, p_reason: 'Conteo de cierre',
  }]);
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await page.getByRole('button', { name: 'Ventas', exact: true }).click();
  await expect(page.getByText('Total cobrado')).toBeVisible();
  expect(state.salesFilters[0].p_from).toBe(state.salesFilters[0].p_to);
  await page.getByLabel('Desde').fill('2026-11-23');
  await page.getByLabel('Hasta').fill('2026-11-24');
  await page.getByRole('button', { name: 'Consultar' }).click();
  await expect.poll(() => state.salesFilters.at(-1)).toEqual({ p_from: '2026-11-23', p_to: '2026-11-24', p_offset: 0 });
  await expect(page.getByText('25m 15s')).toBeVisible();
  await page.getByText('Rosa · Para llevar').click();
  await expect(page.getByText('3 × Hamburguesa')).toBeVisible();
});
