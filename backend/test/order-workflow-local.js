// Explicit integration test. Uses a fresh database on a disposable Unix socket and fake Brevo only.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');
const { createApp } = require('../server');
const { sendOrderEmail } = require('../order-email');

const socket = process.argv[2];
const port = Number(process.argv[3]);
if (!/^\/private\/tmp\/felicia-workflow-db\.[\w-]+$/.test(socket || '') || port < 1024 || port > 65535 || !Number.isInteger(port)) {
  throw Error('Provide a disposable Felicia workflow PostgreSQL socket directory and port.');
}
const database = 'felicia_workflow_' + randomUUID().replaceAll('-', '');
const adminPool = new Pool({host: socket, port, database: 'postgres', user: process.env.USER});
const pool = new Pool({host: socket, port, database, user: process.env.USER});
const messages = [];
const servers = [];
const quote = {
  name: 'Synthetic customer', email: 'quote@example.invalid', cupcakeSelected: true,
  cupcakeQuantity: 24, message: '<Synthetic design>', totalPrice: 400
};
const env = {
  ORDER_WORKFLOW_ENABLED: 'true',
  ORDER_NOTIFICATION_EMAIL: 'info@feliciabakes.co.za',
  COLLECTION_CODE_SECRET: 'a'.repeat(64),
  STAFF_OWNER_PASSWORD: 'local-only-owner-123456',
  ADMIN_TOKEN: 'synthetic-local-legacy-token',
  MAIL_SEND_TRANSPORT: 'brevo',
  MAIL_SEND_ENABLED: 'true',
  BREVO_FREE_SENDING_CONFIRMED: 'true',
  BREVO_API_KEY: 'synthetic'
};

async function fakeBrevo(url, options) {
  assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
  const message = JSON.parse(options.body);
  messages.push(message);
  if (message.subject.startsWith('Design confirmed') && message.to[0].email === 'failure@example.invalid') {
    return new Response('{}', {status: 500});
  }
  return Response.json({messageId: '<' + randomUUID() + '@example.invalid>'});
}

async function start(overrides = {}) {
  const settings = {...env, ...overrides};
  const { app, close } = createApp({pool, env: settings, mailFetch: fakeBrevo});
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  settings.DASHBOARD_ORIGIN = base;
  let cookie;
  async function request(endpoint, method = 'GET', body, {status = 200, headers = {}} = {}) {
    const response = await fetch(base + endpoint, {
      method,
      headers: {Origin:base, 'Content-Type':'application/json', Cookie:cookie || '', ...headers},
      ...(body && {body:JSON.stringify(body)})
    });
    assert((Array.isArray(status) ? status : [status]).includes(response.status), method + ' ' + endpoint + ' returned ' + response.status);
    if (endpoint === '/admin/api/login' && response.ok) cookie = response.headers.get('set-cookie').split(';')[0];
    return response.headers.get('content-type').includes('application/json') ? response.json() : response.text();
  }
  request.login = () => request('/admin/api/login', 'POST', {
    email:'info@feliciabakes.co.za', password:env.STAFF_OWNER_PASSWORD
  });
  request.close = async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await close();
  };
  servers.push(request);
  return request;
}

async function waitFor(predicate) {
  for (let repeat = 0; repeat < 150; repeat++) {
    const found = await predicate();
    if (found) return found;
    await delay(30);
  }
  throw Error('Timed out waiting for a synthetic notification outcome.');
}

function findMessage(reference, title) {
  return messages.find(message => message.subject === title + ' — ' + reference);
}

const receivedDate = new Intl.DateTimeFormat('en-CA', {
  year:'numeric', month:'2-digit', day:'2-digit', timeZone:'Africa/Johannesburg'
}).format(new Date());
const payment = amount => ({id:randomUUID(), amount, receivedDate});
const details = agreedTotal => ({agreedTotal, eventDate:'', eventTime:''});

async function run() {
  await adminPool.query('CREATE DATABASE ' + database);
  for (const file of ['schema.sql', 'business-schema.sql', 'staff-sessions-schema.sql', 'staff-recovery-schema.sql']) {
    await pool.query(await readFile(path.join(__dirname, '..', file), 'utf-8'));
  }
  await pool.query(`
    INSERT INTO orders (order_number, name, email, status, agreed_total_cents)
    VALUES ('HISTORICAL', 'Synthetic historical order', 'old@example.invalid', 'Ready for Collection', 1000)
  `);
  await pool.query(`
    INSERT INTO order_payments (id, order_id, amount_cents, received_date, recorded_by)
    SELECT $1, id, 1000, CURRENT_DATE, 'local fixture' FROM orders WHERE order_number = 'HISTORICAL'
  `, [randomUUID()]);
  const migration = await readFile(path.join(__dirname, '..', 'order-notifications-schema.sql'), 'utf-8');
  await pool.query(migration);
  await pool.query(migration);
  assert.equal((await pool.query('SELECT COUNT(*) AS size FROM order_notifications')).rows[0].size, '0');

  const gated = await start({ORDER_WORKFLOW_ENABLED:'false', ORDER_NOTIFICATION_EMAIL:undefined, NODE_ENV:'production'});
  let gatedAttempts = 0;
  const legacyMail = await sendOrderEmail({email:quote.email}, {env:{...env, NODE_ENV:'production', ORDER_NOTIFICATION_EMAIL:undefined},
    send:async () => { gatedAttempts++; }});
  assert.equal(legacyMail.status, 'not-configured');
  assert.equal(gatedAttempts, 0);
  const gatedQuote = await gated('/orders', 'POST', {...quote, name:'Gated sample'});
  assert.equal(gatedQuote.emailNotification, 'not-configured');
  assert.equal((await gated('/admin/api/session')).collectionVerification, false);
  await gated.close();
  servers.pop();

  const a = await start();
  const b = await start();
  await Promise.all([a.login(), b.login()]);
  assert.equal((await a('/admin/api/session')).collectionVerification, true);
  assert.match(await a('/request-quote.html'), /quote/i);
  assert.match(await a('/admin/'), /Bakery Desk/);
  await a('/admin/api/orders/HISTORICAL/status', 'PATCH', {status:'Ready for Collection'});
  assert.equal((await pool.query('SELECT COUNT(*) AS size FROM order_notifications')).rows[0].size, '0');

  const submitted = await Promise.all(Array.from({length:6}, (_, i) => (i % 2 ? b : a)('/orders', 'POST', quote)));
  const reference = submitted[0].orderNumber;
  assert(submitted.every(result => result.orderNumber === reference));
  assert.equal(submitted.filter(result => !result.duplicate).length, 1);
  const staff = await waitFor(() => findMessage(reference, 'New quote request'));
  const receipt = await waitFor(() => findMessage(reference, 'We received your quote request'));
  assert.deepEqual(staff.to, [{email:'info@feliciabakes.co.za'}]);
  assert.equal(staff.replyTo.email, quote.email);
  assert.match(staff.textContent, /Reply to this email to contact the customer\./);
  assert.match(staff.htmlContent, /&lt;Synthetic design&gt;/);
  assert.doesNotMatch(staff.htmlContent, /Inspiration photos|WhatsApp|Questions\?/);
  assert.deepEqual(receipt.to, [{email:quote.email}]);
  assert.match(receipt.textContent, /https:\/\/feliciabakes\.co\.za\/tracking\.html/);
  assert.match(receipt.textContent, /does not confirm an order/);

  const order = '/admin/api/orders/' + reference;
  const stage = (status, options, collectionCode) => a(order + '/status', 'PATCH', {status, collectionCode}, options);
  await a(order + '/details', 'PATCH', details('400.00'));
  await a(order + '/payments', 'POST', payment('100.00'), {status:201});
  await stage('Deposit Paid');
  await stage('Deposit Paid');
  await stage('Design Confirmed');
  await waitFor(() => findMessage(reference, 'Design confirmed'));
  await stage('Baking');
  await stage('Decorating');
  await stage('Ready for Collection');
  await stage('Collected', {status:409}, '0000-0000-0000-0000');
  assert.equal(findMessage(reference, 'Ready for collection'), undefined);
  assert.equal(findMessage(reference, 'Paid in full'), undefined);

  const lastPayment = payment('300.00');
  const payments = await Promise.all([
    a(order + '/payments', 'POST', lastPayment, {status:[200, 201]}),
    b(order + '/payments', 'POST', lastPayment, {status:[200, 201]})
  ]);
  assert.equal(payments.filter(result => result.duplicate).length, 1);
  const pickup = await waitFor(() => findMessage(reference, 'Ready for collection'));
  assert(pickup.textContent.includes('Your cake is ready. WhatsApp Felicia to arrange collection, and have your pickup code ready.'));
  assert(pickup.textContent.includes('https://wa.me/27813315267'));
  assert.deepEqual([...pickup.htmlContent.matchAll(/href="([^"]+)"/g)].map(match => match[1]),
    ['https://wa.me/27813315267']);
  const code = pickup.textContent.match(/[A-F0-9]{4}(?:-[A-F0-9]{4}){3}/)[0];
  assert.deepEqual(await a('/track/' + reference), {orderNumber:reference, status:'Ready for Collection'});
  assert(!JSON.stringify(await a('/admin/api/orders?search=' + reference)).includes(code));
  await stage('Collected', {status:409}, '0000-0000-0000-0000');
  await a('/orders/' + reference + '/status', 'PATCH', {status:'Collected', collectionCode:code}, {
    status:409, headers:{'x-admin-token':env.ADMIN_TOKEN}
  });
  await a(order + '/details', 'PATCH', details('410.00'));
  await stage('Collected', {status:409}, code);
  await a(order + '/payments', 'POST', payment('10.00'), {status:201});
  await Promise.all([
    stage('Collected', {}, code.toLowerCase()),
    b(order + '/status', 'PATCH', {status:'Collected', collectionCode:code})
  ]);
  await stage('Collected');
  await stage('Ready for Collection', {status:409});
  const collected = await waitFor(() => findMessage(reference, 'Collection recorded'));
  assert.match(collected.textContent, /South Africa time/);
  assert.match(collected.textContent, /If you did not collect or authorise this collection/);
  assert.deepEqual(await a('/track/' + reference), {orderNumber:reference, status:'Collected'});
  assert((await pool.query('SELECT completed_at FROM orders WHERE order_number = $1', [reference])).rows[0].completed_at);
  const forOrder = messages.filter(message => message.subject.endsWith(' — ' + reference));
  assert.equal(forOrder.length, 7);
  assert.equal(new Set(forOrder.map(message => message.headers.idempotencyKey)).size, 7);
  for (const message of forOrder.filter(message => message !== staff)) assert.deepEqual(message.to, [{email:quote.email}]);
  assert(forOrder.filter(message => message !== pickup).every(message => !message.textContent.includes(code)));

  const manualPayload = {requestId:randomUUID(), name:'Synthetic manual', email:'manual@example.invalid', agreedTotal:'250'};
  const manual = (await a('/admin/api/orders/manual', 'POST', manualPayload, {status:201})).order;
  assert.equal((await b('/admin/api/orders/manual', 'POST', manualPayload)).order.order_number, manual.order_number);
  await waitFor(() => findMessage(manual.order_number, 'We received your quote request'));
  const manualUrl = '/admin/api/orders/' + manual.order_number;
  await a(manualUrl + '/payments', 'POST', payment('250'), {status:201});
  await waitFor(() => findMessage(manual.order_number, 'Paid in full'));
  assert.equal(findMessage(manual.order_number, 'Ready for collection'), undefined);
  await a(manualUrl + '/status', 'PATCH', {status:'Ready for Collection'});
  await waitFor(() => findMessage(manual.order_number, 'Ready for collection'));
  assert.equal(messages.filter(message => message.subject.endsWith(' — ' + manual.order_number)).length, 3);

  const failure = await a('/orders', 'POST', {...quote, email:'failure@example.invalid'});
  const failureUrl = '/admin/api/orders/' + failure.orderNumber + '/status';
  await a(failureUrl, 'PATCH', {status:'Design Confirmed'});
  await waitFor(async () => (await pool.query(`
    SELECT state FROM order_notifications JOIN orders ON orders.id = order_notifications.order_id
    WHERE order_number = $1 AND milestone = 'design-confirmed'
  `, [failure.orderNumber])).rows[0]?.state === 'unconfirmed');
  assert.equal((await a('/track/' + failure.orderNumber)).status, 'Design Confirmed');
  const restarted = await start();
  await restarted.login();
  await restarted(failureUrl, 'PATCH', {status:'Design Confirmed'});
  await restarted('/orders', 'POST', {...quote, email:'failure@example.invalid'});
  assert.equal(messages.filter(message => message.subject === 'Design confirmed — ' + failure.orderNumber).length, 1);
  assert.equal(messages.filter(message => message.subject === 'We received your quote request — ' + failure.orderNumber).length, 1);
  assert(messages.every(message => !message.subject.includes('HISTORICAL')));
  console.log('PASS: real PostgreSQL quote and Bakery Desk endpoints, both readiness/payment orders, authenticated code verification, rollback-free provider failure, and retry safety.');
}

run().catch(error => {
  console.error(error.stack);
  process.exitCode = 1;
}).finally(async () => {
  await Promise.all(servers.map(server => server.close()));
  await pool.end();
  await adminPool.query('DROP DATABASE IF EXISTS ' + database);
  await adminPool.end();
});
