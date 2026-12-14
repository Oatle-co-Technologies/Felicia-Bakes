# Felicia Bakes

This repository is the source for the public storefront, the Bakery Desk and the order workflow.

- `docs/` contains the storefront published by GitHub Pages from `main /docs` at `https://feliciabakes.co.za`.
- `backend/` contains the Express app and Bakery Desk. Prisma Compute serves the app from `backend/compute/`.
- Prisma Postgres stores orders and payments. Brevo sends quote and collection notifications.

From `backend/`, run `npm ci` and `npm test`. The Express app serves the same storefront locally from `docs/`. For a production build, install the locked dependencies in `backend/compute/` and run `npm run build:production` there.

See the [backend release guide](backend/README.md) for Prisma deployment, database migrations, the order workflow and rollback.
