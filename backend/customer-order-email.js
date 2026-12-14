const { createBrevo } = require('./brevo');
const { BRAND, renderOutgoingEmail } = require('./outgoing-email-template');

const trackingUrl = BRAND.website + '/tracking.html';
const localDateTime = new Intl.DateTimeFormat('en-ZA', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Johannesburg'
});

function customerMessage(milestone, order, { code }) {
  const reference = order.order_number;
  const messages = {
    'quote-received': ['We received your quote request',
      'Thank you for requesting a quote. Felicia Bakes will review your request and get back to you. This receipt does not confirm an order.'],
    'deposit-paid': ['Deposit received', 'We’ve recorded your deposit. Thank you.'],
    'design-confirmed': ['Design confirmed', 'We’ve confirmed the design for your order.'],
    'paid-in-full': ['Paid in full', 'We’ve recorded full payment. We’ll let you know when your order is ready for collection.'],
    'pickup-ready': ['Ready for collection', [
      'Your cake is ready. WhatsApp Felicia to arrange collection, and have your pickup code ready.',
      BRAND.whatsapp,
      'Your one-time pickup code is ' + code + '.'
    ].join('\n\n')],
    collected: ['Collection recorded', [
      'We recorded collection on ' + (order.completed_at ? localDateTime.format(new Date(order.completed_at)) : '') + ' (South Africa time).',
      'If you did not collect or authorise this collection, please reply to this email or WhatsApp Felicia at ' + BRAND.whatsapp + '.'
    ].join('\n\n')]
  };
  const [title, body] = messages[milestone];
  const subject = title + ' — ' + reference;
  const lines = [body, 'Your reference is ' + reference + '.'];
  if (milestone !== 'pickup-ready') lines.push('Track your order at ' + trackingUrl);
  const text = lines.join('\n\n');
  const html = milestone === 'pickup-ready' ? renderOutgoingEmail({ subject, text, footer: false }).html : undefined;
  return { subject, text, html };
}

async function sendCustomerOrderEmail(order, event, { env, send, code }) {
  return createBrevo(env, { send }).send({
    ...customerMessage(event.milestone, order, { code }),
    from: BRAND.replyTo,
    to: order.email.trim(),
    requestId: event.message_key,
    tag: 'felicia-bakes-order-milestone'
  });
}

module.exports = { sendCustomerOrderEmail };
