export function ordersForDispatch(orders) {
  return orders?.filter(order => order.status !== 'Entregada' && order.status !== 'Cancelada');
}

export function countReadyOrders(orders) {
  return orders?.filter(order => order.status === 'Lista').length ?? 0;
}

export function ordersForKitchen(orders) {
  return {
    queue: orders?.filter(order => order.status === 'Pendiente' || order.status === 'En preparación'),
    ready: orders?.filter(order => order.status === 'Lista'),
    cancelled: orders?.filter(order => order.status === 'Cancelada'),
  };
}
