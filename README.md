# Velurian Standalone API Backend

Express + TypeScript API tier. This is the only service that connects to
PostgreSQL using Prisma. It can run as multiple stateless nodes behind HAProxy;
JWT authentication and order/cart data are not stored in backend process memory.

## Local development

Prerequisites: Node.js and PostgreSQL. Configure `.env` (see `.env.example`),
then from this directory run:

```powershell
npm install
npx prisma db push
npx prisma db seed
npm run dev
```

The API binds to `0.0.0.0:5000`; use `http://127.0.0.1:5000` from local clients.
Local seed credentials:

- Administrator: `test.customer@proxmox-shop.local` / `dev-test-password`
- Customer: `test.client@velorian.local` / `dev-client-password`

These are development-only credentials. Change them before exposing a deployment.

## Production

```powershell
npm run build
npm start
```

Use the same `DATABASE_URL` and `JWT_SECRET` on both backend nodes; set `HOST`
and `PORT` per node. Configure production `CORS_ORIGIN` as a comma-separated
list of trusted origins (the wildcard in the example is for local development only). Both
`GET /health` and `GET /api/health` query PostgreSQL and return `503` when the
database is unavailable; use `/health` for HAProxy checks.

For uploads in a multi-node deployment, set `UPLOAD_DIR` to the same shared
persistent mount on both backend nodes so product images remain available
regardless of which node serves the request.

Order creation at `POST /api/order` atomically reserves stock, updates `sold`,
creates the order and initial status history, and supports `Idempotency-Key`.
`GET /api/order` includes current product stock on each line item.
