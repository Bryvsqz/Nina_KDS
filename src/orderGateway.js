const activeStatuses = ['Pendiente', 'En preparación', 'Lista'];
const recentWindowMs = 10 * 60 * 1000;

export function createOrderGateway(supabase) {
  return {
    async list(view) {
      if (view === 'sound') {
        const { data, error } = await supabase.from('orders').select('id,status,version')
          .in('status', activeStatuses).abortSignal(AbortSignal.timeout(8000));
        if (error) throw error;
        return data;
      }
      const since = new Date(Date.now() - recentWindowMs).toISOString();
      const active = `status.in.(${activeStatuses.join(',')})`;
      const lineFields = view === 'waiter' ? 'id,dish_name,quantity,note,unit_price' : 'id,dish_name,quantity,note';
      const query = supabase.from('orders')
        .select(`id,created_at,completed_at,cancelled_at,status,version,table_id,table_name,submitted_by,order_type,pickup_reference,pickup_tracks_payment,pickup_paid_at,note,bill_id,bill:table_bills(status),order_items(${lineFields})`
          + (view === 'waiter' ? ',open_bill:table_bills()' : ''))
        .order('created_at').order('id');

      if (view === 'kitchen') {
        query.or(`${active},and(status.eq.Cancelada,cancelled_at.gte.${since})`);
      } else if (view === 'pickup') {
        query.in('status', activeStatuses).eq('order_type', 'pickup');
      } else {
        query.eq('open_bill.status', 'open').or(
          `${active},and(order_type.eq.table,status.eq.Entregada,or(completed_at.gte.${since},open_bill.not.is.null)),and(order_type.eq.pickup,status.eq.Entregada,pickup_tracks_payment.eq.true,pickup_paid_at.is.null)`,
        );
      }

      const { data, error } = await query.abortSignal(AbortSignal.timeout(8000));
      if (error) throw error;
      return data.map(row => ({
        id: row.id,
        status: row.status,
        version: row.version,
        createdAt: row.created_at,
        completedAt: row.completed_at,
        cancelledAt: row.cancelled_at,
        tableId: row.table_id,
        tableName: row.table_name,
        submittedBy: row.submitted_by,
        type: row.order_type,
        pickupReference: row.pickup_reference,
        tracksPayment: row.pickup_tracks_payment,
        pickupPaidAt: row.pickup_paid_at,
        note: row.note,
        billId: row.bill_id,
        billStatus: row.bill?.status,
        items: row.order_items.map(item => ({
          id: item.id, name: item.dish_name, quantity: item.quantity, note: item.note, price: item.unit_price,
        })),
      }));
    },

    subscribe(view, refresh) {
      const channel = supabase.channel(`kds-orders:${view}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'table_bills' }, refresh)
        .subscribe(status => { if (status === 'SUBSCRIBED') refresh(); });
      return () => supabase.removeChannel(channel);
    },

    async transition({ id, version }, action) {
      const request = action === 'pay_pickup'
        ? supabase.rpc('register_pickup_payment', { p_order_id: id })
        : supabase.rpc('transition_order', { p_order_id: id, p_action: action, p_expected_version: version });
      const { data, error } = await request.abortSignal(AbortSignal.timeout(8000));
      if (error) throw error;
      return data;
    },

    async findPickupPayment(id) {
      const { data, error } = await supabase.rpc('find_pickup_payment', { p_order_id: id })
        .abortSignal(AbortSignal.timeout(8000));
      if (error) throw error;
      return data;
    },
  };
}
