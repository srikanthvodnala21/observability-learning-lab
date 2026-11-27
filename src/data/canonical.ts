import { buildTrace } from '../sim/traceUtils';

/** The canonical IDs used throughout modules 10-15. The trace ID is the example from the W3C Trace Context specification. */
export const IDS = {
  trace: '4bf92f3577b34da6a3ce929d0e0e4736',
  gateway: '00f067aa0ba902b7',
  auth: 'b7ad6b7169203331',
  order: '00f067aa0ba902b8',
  payment: '00f067aa0ba902b9',
  db: '00f067aa0ba902c0',
};

/** Gateway 4500 ms → Auth 40 ms, Order 4400 ms → (Payment 3800 ms, DB 200 ms) */
export const canonicalTrace = () =>
  buildTrace({
    traceId: IDS.trace,
    title: 'POST /api/v1/orders',
    root: {
      service: 'api-gateway',
      name: 'POST /api/v1/orders',
      id: IDS.gateway,
      at: 0,
      dur: 4500,
      attrs: { 'http.request.method': 'POST', 'url.path': '/api/v1/orders', 'http.response.status_code': 201 },
      children: [
        { service: 'auth-service', name: 'POST /auth/validate', id: IDS.auth, at: 5, dur: 40, attrs: { 'enduser.id': 'customer-58213' } },
        {
          service: 'order-service',
          name: 'POST /orders',
          id: IDS.order,
          at: 50,
          dur: 4400,
          attrs: { 'order.id': 'ord-58213', 'order.item.sku': 'SKU-2210' },
          children: [
            { service: 'payment-service', name: 'POST /payments/authorize', id: IDS.payment, at: 80, dur: 3800, attrs: { 'peer.service': 'payment-processor', 'server.address': 'api.payments.example' } },
            { service: 'orders-db', name: 'INSERT shop.orders', kind: 'CLIENT', id: IDS.db, at: 3920, dur: 200, attrs: { 'db.system': 'postgresql', 'db.operation.name': 'INSERT' } },
          ],
        },
      ],
    },
  })[0];

