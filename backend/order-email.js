const { randomUUID } = require('node:crypto');
const { createBrevo } = require('./brevo');
const { BRAND, escapeHTML } = require('./outgoing-email-template');
const { validEmail } = require('./staff-accounts');

async function sendOrderEmail(order, { env = process.env, send = fetch, requestId, quoteStatus = order.status } = {}) {
  const to = env.ORDER_NOTIFICATION_EMAIL?.trim();
  if (!validEmail(to)) return { status: 'not-configured' };
  const replyTo = validEmail(order.email?.trim()) ? order.email.trim() : undefined;
  const useBrevo = env.MAIL_SEND_TRANSPORT === 'brevo';
  const configured = useBrevo
    ? env.MAIL_SEND_ENABLED === 'true' &&
      env.BREVO_FREE_SENDING_CONFIRMED === 'true' &&
      Boolean(env.BREVO_API_KEY || env.BREVO_API_KEY_B64)
    : env.RESEND_API_KEY?.startsWith('re_') && env.EMAIL_FROM?.includes('@');
  if (!configured) return { status: 'not-configured' };

  const eventDate = order.event_date instanceof Date
    ? new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(order.event_date)
    : order.event_date;
  const lines = [
    `New Felicia Bakes quote request: ${order.order_number}`,
    `Status: ${quoteStatus}`,
    '', 'Customer details',
    `Name: ${order.name}`, `Phone: ${order.phone_number || 'Not provided'}`,
    `Email: ${order.email || 'Not provided'}`, '', 'Order details',
    `Cake: ${order.cake_selected ? 'Yes' : 'No'}`,
    `Flavour: ${order.flavour || 'Not specified'}`,
    `Size: ${order.cake_size || 'Not specified'}`,
    `Design: ${order.design_type || 'Not specified'}`,
    `Cupcakes: ${order.cupcake_selected ? 'Yes' : 'No'}`,
    `Cupcake style: ${order.cupcake_topping || 'Not specified'}`,
    `Cupcake quantity: ${order.cupcake_quantity || 0}`,
    `Filling: ${order.filling || 'Not specified'}`,
    `Colours: ${order.color_scheme || 'Not specified'}`,
    `Dietary notes: ${order.dietary || 'Not provided'}`,
    `Occasion: ${order.occasion || 'Not provided'}`,
    `Event date: ${eventDate || 'Not provided'}`,
    `Event time: ${order.event_time || 'Not provided'}`,
    '', 'Design request and other products', order.message || 'Not provided',
    '', replyTo ? 'Reply to this email to contact the customer.' : 'No customer email address was provided.'
  ];
  const message = {
    to,
    subject: `New quote request — ${order.order_number}`,
    text: lines.join('\n'),
  };
  try {
    if (useBrevo) {
      const delivery = await createBrevo(env, { send }).send({
        ...message,
        from: BRAND.replyTo,
        replyTo,
        requestId,
        html: '<div style="white-space:pre-wrap">' + escapeHTML(message.text).replace(/\n/g, '<br>') + '</div>',
        tag: 'felicia-bakes-quote',
      });
      return { status: 'sent', id: delivery.messageId };
    }

    const response = await send('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `order-notification/${order.id || randomUUID()}`
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(replyTo ? { reply_to: replyTo } : {})
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return { status: 'failed', code: response.status };
    const data = await response.json();
    return data.id ? { status: 'sent', id: data.id } : { status: 'failed' };
  } catch {
    return { status: 'failed' };
  }
}
module.exports = { sendOrderEmail };
