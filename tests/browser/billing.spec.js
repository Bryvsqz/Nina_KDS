import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const tableId = '11111111-1111-4111-8111-111111111111';
const visitId = '22222222-2222-4222-8222-222222222222';
const dishId = '33333333-3333-4333-8333-333333333333';
const billId = '44444444-4444-4444-8444-444444444444';
const userId = '55555555-5555-4555-8555-555555555555';

async function mockBackend(page, { role = 'waiter', enabled = true, price = '10.50', total = '31.50', hasPending = false, payment = 'success', submission = 'success' } = {}) {
  const state = {
    enabled, price, hasPending, total, occupied: true, paid: false, billId, version: 4, paidBills: [],
    paymentCalls: 0, released: false, savedPrices: [],
  };
  const items = () => [{ id: 'line-1', order_id: 'order-old', dish_name: 'Hamburguesa', quantity: 3,
    ordered_quantity: 3, unit_price: state.price ?? '10.50', subtotal: state.total, note: '', cancelled: false }];
  const bill = () => ({ id: state.billId, status: 'open', version: state.version,
    total: state.total, has_pending: state.hasPending, items: items() });
  await page.route('http://127.0.0.1:54321/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const body = route.request().postDataJSON();
    let data;
    if (path.includes('/auth/v1/token')) {
      const claims = Buffer.from(JSON.stringify({ sub: userId, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
      data = { access_token: `eyJhbGciOiJIUzI1NiJ9.${claims}.local-test-signature`, refresh_token: 'local-test-refresh', token_type: 'bearer', expires_in: 3600,
        user: { id: userId, email: 'prueba@example.com', app_metadata: { provider: 'email' }, user_metadata: {}, aud: 'authenticated' } };
    } else if (path.endsWith('/profiles')) data = [{ role }];
    else if (path.endsWith('/restaurant_tables')) data = [{ id: tableId, name: 'Mesa 1' }];
    else if (path.endsWith('/dishes')) data = [{ id: dishId, name: 'Hamburguesa', price: state.price, available: true, category: 'Platos' }];
    else if (path.endsWith('/orders')) data = [];
    else if (path.endsWith('/rpc/get_service_tables')) data = [{ id: tableId, name: 'Mesa 1', occupied: state.occupied,
      visit_id: state.occupied ? visitId : null, billing_enabled: state.enabled, has_open_bill: state.occupied && !state.paid, paid: state.paid, last_released_at: null },
      { id: '66666666-6666-4666-8666-666666666666', name: 'Mesa 2', occupied: false, paid: false }];
    else if (path.endsWith('/rpc/get_billing_status')) data = { enabled: state.enabled, unpriced_count: state.price === null ? 1 : 0 };
    else if (path.endsWith('/rpc/get_table_account')) data = { table_id: tableId, table_name: 'Mesa 1', enabled: state.enabled,
      visit_id: state.occupied ? visitId : null, total_due: state.paid || !state.occupied ? '0' : state.total,
      total_paid: String(state.paidBills.reduce((sum, row) => sum + Number(row.total), 0)),
      bills: state.occupied ? [...state.paidBills, ...(state.paid ? [] : [bill()])] : [] };
    else if (path.endsWith('/rpc/mark_bill_paid')) {
      state.paymentCalls += 1;
      if (payment === 'stale') {
        state.total = '42.00'; state.version += 1;
        await route.fulfill({ status: 409, json: { code: 'KD001', message: 'La cuenta cambió. Revisa el detalle actualizado antes de marcarla como pagada' } });
        return;
      }
      state.paidBills.push({ ...bill(), status: 'paid', paid_at: new Date().toISOString(), paid_by: userId });
      state.paid = true;
      if (payment === 'lost') { await route.abort('failed'); return; }
      data = { id: state.billId, total: state.total };
    } else if (path.endsWith('/rpc/release_table')) { state.occupied = false; state.released = true; state.paid = false; data = null; }
    else if (path.endsWith('/rpc/submit_order')) {
      if (submission === 'stale') {
        await route.fulfill({ status: 409, json: { code: 'KD002', message: 'La mesa fue liberada desde que la seleccionaste. Vuelve a seleccionar la mesa antes de enviar' } });
        return;
      }
      state.paid = false; state.hasPending = true; state.total = state.price;
      state.billId = '77777777-7777-4777-8777-777777777777'; state.version += 1;
      data = '88888888-8888-4888-8888-888888888888';
    } else if (path.endsWith('/rpc/save_menu_item')) {
      state.savedPrices.push(body.p_price); state.price = body.p_price; data = dishId;
    } else if (path.endsWith('/rpc/enable_table_billing')) { state.enabled = true; data = null; }
    else if (path.endsWith('/rpc/find_submitted_order')) data = null;
    else throw new Error(`Unexpected local test request: ${path}`);
    await route.fulfill({ json: data });
  });
  await page.goto('/');
  await page.getByLabel('Correo').fill('prueba@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('local-test-password');
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  if (role === 'admin') await page.getByRole('button', { name: 'Mesas', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Mesas', exact: true })).toBeVisible();
  return state;
}

test('móvil: total completo, pago y limpieza son acciones separadas', async ({ page }) => {
  const state = await mockBackend(page);
  const markers = page.locator('.tables-grid .table-marker');
  const first = await markers.nth(0).boundingBox(), second = await markers.nth(1).boundingBox();
  expect(first.y).toBe(second.y);
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  const account = page.getByRole('region', { name: 'Cuenta de la mesa' });
  await expect(account.getByText(/31\.50/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Liberar mesa' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await mkdir('outputs', { recursive: true });
  await page.screenshot({ path: 'outputs/precios-cuentas-movil.png', fullPage: true });
  page.once('dialog', dialog => dialog.accept());
  await account.getByRole('button', { name: 'Marcar como pagada' }).click();
  await expect(page.getByText('Pagada · por limpiar', { exact: true })).toBeVisible();
  await expect(account.getByText(/Todas las cuentas están saldadas/)).toBeVisible();
  expect(state.released).toBe(false);
  await expect(page.getByRole('button', { name: 'Liberar mesa' })).toBeEnabled();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Liberar mesa' }).click();
  await expect(page.getByText('Libre', { exact: true })).toBeVisible();
  expect(state.paymentCalls).toBe(1);
  expect(state.released).toBe(true);
});

test('sin conexión se bloquean pago y liberación', async ({ page, context }) => {
  await mockBackend(page);
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Marcar como pagada' })).toBeEnabled();
  await context.setOffline(true);
  await expect(page.getByText(/La cuenta puede estar desactualizada/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Marcar como pagada' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Liberar mesa' })).toBeDisabled();
  await context.setOffline(false);
});

test('una versión desactualizada muestra error y refresca el total', async ({ page }) => {
  await mockBackend(page, { payment: 'stale' });
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Marcar como pagada' }).click();
  await expect(page.getByRole('alert')).toContainText('La cuenta cambió');
  await expect(page.locator('.bill-total')).toContainText('42.00');
});

test('respuesta de pago perdida se reconcilia sin duplicar ni liberar la mesa', async ({ page }) => {
  const state = await mockBackend(page, { payment: 'lost' });
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Marcar como pagada' }).click();
  await expect(page.getByText(/Todas las cuentas están saldadas/)).toBeVisible();
  expect(state.paymentCalls).toBe(1);
  expect(state.released).toBe(false);
});

test('consumo adicional conserva la cuenta pagada y usa el estimado del menú', async ({ page }) => {
  await mockBackend(page);
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Marcar como pagada' }).click();
  await expect(page.getByText(/Todas las cuentas están saldadas/)).toBeVisible();
  await page.getByRole('button', { name: 'Nuevo pedido para esta mesa' }).click();
  await page.getByRole('button', { name: 'Agregar Hamburguesa', exact: true }).click();
  await expect(page.locator('.draft-total')).toContainText('10.50');
  await page.getByRole('button', { name: 'Enviar comanda', exact: true }).click();
  await expect(page.getByText(/Comanda confirmada/)).toBeVisible();
  await page.getByRole('button', { name: 'Mesas', exact: true }).click();
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cuenta adicional pendiente' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Cuentas pagadas/ })).toContainText('31.50');
  await expect(page.getByRole('button', { name: 'Marcar como pagada' })).toBeDisabled();
});

test('importe cero permite cerrar sin cobro', async ({ page }) => {
  await mockBackend(page, { total: '0.00' });
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Cerrar sin cobro', exact: true }).click();
  await expect(page.getByText(/Cuenta cerrada sin cobro/)).toBeVisible();
});

test('envío de una visita anterior conserva los productos y exige volver a elegir mesa', async ({ page }) => {
  await mockBackend(page, { submission: 'stale' });
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo pedido para esta mesa' }).click();
  await page.getByRole('button', { name: 'Agregar Hamburguesa', exact: true }).click();
  await page.getByRole('button', { name: 'Enviar comanda', exact: true }).click();
  await expect(page.getByRole('alert').first()).toContainText('Vuelve a seleccionar la mesa');
  await expect(page.getByLabel('Mesa activa')).toHaveValue('');
  await expect(page.getByLabel('Mesa activa')).toBeFocused();
  await expect(page.locator('.draft-line')).toContainText('Hamburguesa');
  await expect(page.getByRole('button', { name: 'Enviar comanda', exact: true })).toBeEnabled();
});

test('administrador consulta cuentas sin acciones de pago', async ({ page }) => {
  await mockBackend(page, { role: 'admin' });
  await page.getByRole('button', { name: 'Mesa 1 Ocupada', exact: true }).click();
  await expect(page.locator('.bill-total')).toContainText('31.50');
  await expect(page.getByRole('button', { name: 'Marcar como pagada' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Liberar mesa' })).toHaveCount(0);
});

test('menú: sin precio, validación local, guardado en cero y activación', async ({ page }) => {
  const state = await mockBackend(page, { role: 'admin', enabled: false, price: null });
  await page.getByRole('button', { name: 'Editar menú', exact: true }).click();
  const price = page.getByRole('textbox', { name: 'Precio de Hamburguesa', exact: true });
  await expect(price).toHaveAttribute('placeholder', 'Sin precio');
  await expect(page.getByRole('button', { name: 'Activar cuentas de mesa' })).toBeDisabled();
  await price.fill('1.234');
  await expect(price).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Guardar cambios de Hamburguesa', exact: true })).toBeDisabled();
  await expect(page.getByText('Tienes cambios del menú sin guardar.')).toBeVisible();
  await price.fill('0');
  await page.getByRole('button', { name: 'Guardar cambios de Hamburguesa', exact: true }).click();
  await expect(page.getByText('Cambios guardados.')).toBeVisible();
  expect(state.savedPrices).toEqual(['0.00']);
  await expect(page.getByRole('button', { name: 'Activar cuentas de mesa' })).toBeEnabled();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Activar cuentas de mesa' }).click();
  await expect(page.getByText('Cuentas de mesa activadas.', { exact: true })).toBeVisible();
});
