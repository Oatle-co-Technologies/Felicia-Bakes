const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { BRAND } = require('./outgoing-email-template');
const { validEmail } = require('./staff-accounts');
const { sendCustomerOrderEmail } = require('./customer-order-email');
const { updateOrderStatus } = require('./order-status');

const statusMilestones = {
  'Deposit Paid': 'deposit-paid',
  'Design Confirmed': 'design-confirmed',
  Collected: 'collected'
};
const READY = 'Ready for Collection';

class OrderWorkflowError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

async function transaction(pool, run) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(rollbackError => { broken = rollbackError; });
    throw error;
  } finally {
    client.release(broken);
  }
}

// Quotes can have an estimate before staff enter the actual agreed price.
const balanceCovered = order => `(${order}.agreed_total_cents > 0 AND
  COALESCE((SELECT SUM(amount_cents) FROM order_payments WHERE order_id = ${order}.id), 0)
    >= ${order}.agreed_total_cents)`;

async function isPaid(db, order) {
  if (!order.agreed_total_cents) return false;
  const result = await db.query(
    `SELECT ${balanceCovered('o')} AS paid FROM orders o WHERE o.id = $1`, [order.id]
  );
  return result.rows[0]?.paid === true;
}

async function queue(db, order, milestone) {
  if (milestone !== 'staff-quote' && !validEmail(order.email?.trim())) return;
  await db.query(`
    INSERT INTO order_notifications (order_id, milestone, message_key)
    VALUES ($1, $2, $3) ON CONFLICT (order_id, milestone) DO NOTHING
  `, [order.id, milestone, randomUUID()]);
}

function collectionCode(secret, messageKey) {
  // The per-order pickup message UUID remains stable. No code is stored or logged.
  return createHmac('sha256', secret).update('felicia-collection:' + messageKey)
    .digest('hex').slice(0, 16).toUpperCase();
}

function createOrderWorkflow(pool, { env, notifyOrder, send }) {
  if (env.ORDER_WORKFLOW_ENABLED !== 'true' || env.DASHBOARD_DEMO === 'true') return null;
  const codeSecret = env.COLLECTION_CODE_SECRET;
  if (env.MAIL_SEND_TRANSPORT !== 'brevo' || env.MAIL_SEND_ENABLED !== 'true' ||
      env.BREVO_FREE_SENDING_CONFIRMED !== 'true' || !(env.BREVO_API_KEY || env.BREVO_API_KEY_B64)) {
    throw new Error('Order workflow requires the existing enabled Brevo configuration.');
  }
  if (env.ORDER_NOTIFICATION_EMAIL?.trim().toLowerCase() !== BRAND.replyTo) {
    throw new Error('Order workflow requires ORDER_NOTIFICATION_EMAIL to be the Felicia Bakes business inbox.');
  }
  if (!/^[a-f0-9]{64}$/i.test(codeSecret || '')) {
    throw new Error('Order workflow requires COLLECTION_CODE_SECRET (64 hex characters).');
  }

  async function enqueueReceipt(db, order, { staff = false } = {}) {
    if (staff) await queue(db, order, 'staff-quote');
    await queue(db, order, 'quote-received');
  }

  // Payment, agreed price, stage, and collection mutations serialize on the same order.
  async function change(number, mutate) {
    const result = await transaction(pool, async db => {
      const { rows: [before] } = await db.query(
        'SELECT * FROM orders WHERE lower(order_number) = lower($1) FOR UPDATE', [number]);
      if (!before) return null;
      const wasPaid = await isPaid(db, before);
      const result = await mutate(db, before, wasPaid);
      const after = result.order;
      const statusChanged = before.status !== after.status;
      const paid = await isPaid(db, after);

      if (statusChanged && Object.hasOwn(statusMilestones, after.status)) {
        await queue(db, after, statusMilestones[after.status]);
      }
      if (!wasPaid && paid && after.status !== 'Collected') await queue(db, after, 'paid-in-full');
      if (after.status === READY && paid && (statusChanged || !wasPaid)) {
        await queue(db, after, 'pickup-ready');
      }
      return result;
    });
    wake();
    return result;
  }

  async function saveStatus(number, status, submittedCode, staff) {
    const result = await change(number, async (db, order, paid) => {
      if (status === order.status) return { order };
      if (order.status === 'Collected') throw new OrderWorkflowError('Collection has already been recorded.');
      if (status === 'Collected') {
        if (!staff) throw new OrderWorkflowError('Record collection in Bakery Desk.');
        if (order.status !== READY || !paid) {
          throw new OrderWorkflowError('Collection requires a ready order with full payment recorded.');
        }
        const { rows: [event] } = await db.query(`
          SELECT message_key FROM order_notifications
          WHERE order_id = $1 AND milestone = 'pickup-ready' AND started_at IS NOT NULL
        `, [order.id]);
        if (!event) throw new OrderWorkflowError('This order has no issued collection code.');
        const code = typeof submittedCode === 'string' && submittedCode.length <= 24
          ? submittedCode.trim().toUpperCase().replaceAll('-', '') : '';
        const expected = collectionCode(codeSecret, event.message_key);
        if (!/^[A-F0-9]{16}$/.test(code) ||
            !timingSafeEqual(Buffer.from(code), Buffer.from(expected))) {
          throw new OrderWorkflowError('The collection code is incorrect.');
        }
      }
      return { order: await updateOrderStatus(db, order.order_number, status) };
    });
    return result?.order;
  }

  async function claim() {
    const { rows: [event] } = await pool.query(`
      WITH next AS (
        SELECT n.id FROM order_notifications n JOIN orders o ON o.id = n.order_id
        WHERE n.state = 'pending' AND (
          n.milestone <> 'pickup-ready' OR (o.status = $1 AND ${balanceCovered('o')})
        )
        ORDER BY n.id LIMIT 1 FOR UPDATE OF n SKIP LOCKED
      )
      UPDATE order_notifications n SET state = 'sending', started_at = now()
      FROM next WHERE n.id = next.id RETURNING n.*
    `, [READY]);
    return event;
  }

  async function deliver(event) {
    let state = 'unconfirmed';
    let providerId = null;
    try {
      const { rows: [order] } = await pool.query(
        `SELECT o.*, ${balanceCovered('o')} AS fully_paid FROM orders o WHERE o.id = $1`, [event.order_id]);
      if (event.milestone === 'pickup-ready' && (order.status !== READY || !order.fully_paid)) {
        // This claim has made no provider call. It can wait for readiness to be restored.
        await pool.query("UPDATE order_notifications SET state = 'pending', started_at = NULL WHERE id = $1", [event.id]);
        return;
      }
      if (event.milestone === 'staff-quote') {
        const result = await notifyOrder(order, {
          env, send, requestId: event.message_key, quoteStatus: 'Quote Requested'
        });
        if (result.status === 'sent') {
          state = 'accepted';
          providerId = result.id;
        }
      } else {
        const code = event.milestone === 'pickup-ready'
          ? collectionCode(codeSecret, event.message_key).match(/.{4}/g).join('-') : undefined;
        const result = await sendCustomerOrderEmail(order, event, { env, send, code });
        if (result.accepted) {
          state = 'accepted';
          providerId = result.messageId;
        }
      }
    } catch {
      // A timeout can happen after acceptance. Never automatically resend a claimed message.
    }
    if (state === 'unconfirmed') console.warn('Order notification outcome unconfirmed.', event.id, event.milestone);
    await pool.query('UPDATE order_notifications SET state = $1, provider_message_id = $2 WHERE id = $3',
      [state, providerId, event.id]);
  }

  let active = null;
  let stopped = false;
  let wakeRequested = false;
  function wake() {
    if (stopped) return;
    if (active) {
      wakeRequested = true;
      return;
    }
    wakeRequested = false;
    active = (async () => {
      for (let i = 0; i < 20 && !stopped; i++) {
        const event = await claim();
        if (!event) break;
        await deliver(event);
      }
    })().catch(() => console.warn('Could not process the order notification queue.'))
      .finally(() => {
        active = null;
        if (wakeRequested) wake();
      });
  }

  const poll = setInterval(wake, 10000);
  poll.unref();
  wake();

  return {
    change, enqueueReceipt, saveStatus, wake,
    async createManual(save) {
      const result = await transaction(pool, async db => {
        const result = await save(db);
        if (result.created) await enqueueReceipt(db, result.order);
        return result;
      });
      wake();
      return result;
    },
    close() {
      stopped = true;
      clearInterval(poll);
      return active;
    }
  };
}

module.exports = { createOrderWorkflow, OrderWorkflowError };
