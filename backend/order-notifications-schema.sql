-- Apply after business-schema.sql. This creates an empty queue and enqueues no historical orders.
BEGIN;
CREATE TABLE IF NOT EXISTS public.order_notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES public.orders(id),
  milestone text NOT NULL CHECK (milestone IN (
    'staff-quote', 'quote-received', 'deposit-paid', 'design-confirmed',
    'paid-in-full', 'pickup-ready', 'collected'
  )),
  message_key uuid NOT NULL UNIQUE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'accepted', 'unconfirmed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  provider_message_id text,
  UNIQUE (order_id, milestone)
);
CREATE INDEX IF NOT EXISTS order_notifications_pending_idx
  ON public.order_notifications(id) WHERE state = 'pending';
COMMIT;
