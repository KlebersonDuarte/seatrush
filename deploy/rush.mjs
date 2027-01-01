import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const [mode, amount = '3000'] = process.argv.slice(2);
const people = Number(amount);
if (!Number.isInteger(people) || people < 1 || people > 5_000) throw new Error('Choose from 1 to 5000 people.');

const node = 'seatrush-control-plane';
const host = `${node}:30080`;
const api = `http://${host}/api/v1`;
const event = randomUUID();
const eventName = 'Rush Hour Rehearsal';
const harborTheater = '0a000000-0000-4000-8000-000000000003';
const insideAtOnce = 300;
const arrivalTime = 40_000;
const opensAt = Date.now() + 55_000;
const giveUpAt = opensAt + 6 * 60_000;
const separator = '\u001e';

const run = promisify(execFile);
const count = { arrived: 0, waiting: 0, inside: 0, paid: 0, declined: 0, soldOut: 0, lost: 0 };
const answers = { total: 0, times: [], failures: new Map(), reconnections: 0, disputes: 0 };
const bought = [];
const surprises = [];
const copies = [];
const timeOf = (moment) => `${((moment - opensAt) / 1_000).toFixed(0)}s`;

async function kubectl(...args) {
  const { stdout } = await run('kubectl', ['--context', 'kind-seatrush', '-n', 'seatrush', ...args], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.trim();
}

const query = (sql) =>
  kubectl('exec', 'postgres-0', '--', 'psql', '-U', 'postgres', '-d', 'seatrush', '-AtF', ' ', '-c', sql);

function noteFailure(reason) {
  answers.failures.set(reason, (answers.failures.get(reason) ?? 0) + 1);
}

// A copy can leave at any moment and take its log away, so the reason is read right now.
async function noteSurprise(request) {
  surprises.push(`${timeOf(Date.now())} ${request}`);
  if (surprises.length > 3) return;
  const log = await kubectl('logs', '--selector', 'app=api', '--since', '20s', '--tail', '-1').catch(() => '');
  const [, reason] = log.match(/fail: Microsoft\.AspNetCore\.Diagnostics.*\n((?: {6}.*\n?){1,14})/) ?? [];
  console.log(`   unexpected error in ${request}\n${reason ?? '      The reason was not found in the log.'}`);
}

class Visitor {
  cookies = new Map();

  async call(method, path, body, headers = {}) {
    for (let wait = 250; ; wait = Math.min(wait * 2, 4_000)) {
      const started = performance.now();
      try {
        const response = await fetch(api + path, {
          method,
          headers: { Cookie: this.cookie, 'Content-Type': 'application/json', Origin: `http://${host}`, ...headers },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(20_000),
        });
        const text = await response.text();
        answers.total++;
        answers.times.push(performance.now() - started);
        for (const cookie of response.headers.getSetCookie()) this.keep(cookie);
        const content = text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null;
        // The API always explains a 404. Without an explanation, it came from an entrance that is still starting.
        const answered = response.status < 500 && response.status !== 429 && (response.status !== 404 || content);
        if (answered) return { status: response.status, body: content };
        noteFailure(`HTTP ${response.status} ${content?.code ?? 'from the entrance'}`);
        if (content?.code === 'unexpected_error') noteSurprise(`${method} ${path.replaceAll(event, '{event}')}`);
      } catch (error) {
        answers.total++;
        noteFailure(error.cause?.code ?? error.name);
      }
      if (Date.now() > giveUpAt) throw new Error(`${method} ${path} never worked`);
      await sleep(wait * (0.5 + Math.random()));
    }
  }

  get cookie() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  keep(header) {
    const [, name, value] = header.match(/^([^=]+)=([^;]*)/);
    if (value) this.cookies.set(name, value);
    else this.cookies.delete(name);
  }

  // The same channel of the site: one stream, opened again when the connection drops.
  async *follow(hub, left) {
    for (let wait = 250; Date.now() < giveUpAt && !left?.aborted; wait = Math.min(wait * 2, 4_000)) {
      const socket = new WebSocket(`ws://${host}/live/${hub}`, { headers: { Cookie: this.cookie } });
      const received = [];
      let wake = () => {};
      let closed = false;
      socket.onopen = () => {
        socket.send(JSON.stringify({ protocol: 'json', version: 1 }) + separator);
        socket.send(
          JSON.stringify({ type: 4, invocationId: '1', target: 'Watch', arguments: [event] }) + separator,
        );
      };
      socket.onmessage = ({ data }) => {
        for (const part of data.split(separator).filter(Boolean)) {
          const message = JSON.parse(part);
          if (message.type === 2) received.push(message.item);
          if (message.type === 3 || message.type === 7) closed = true;
        }
        wake();
      };
      socket.onerror = () => {};
      socket.onclose = () => {
        closed = true;
        wake();
      };
      const leave = () => {
        closed = true;
        wake();
      };
      left?.addEventListener('abort', leave);
      const pulse = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 6 }) + separator);
      }, 10_000);
      try {
        while (!closed || received.length > 0) {
          if (received.length === 0) await new Promise((resolve) => (wake = resolve));
          while (received.length > 0) {
            wait = 250;
            yield received.shift();
          }
        }
      } finally {
        clearInterval(pulse);
        left?.removeEventListener('abort', leave);
        socket.close();
      }
      if (left?.aborted) return;
      answers.reconnections++;
      await sleep(wait * (0.5 + Math.random()));
    }
    throw new Error(`the channel ${hub} never ended`);
  }

  async waitForTurn() {
    for await (const place of this.follow('lines')) {
      if (place.phase === 'called') {
        const entry = await this.call('POST', `/events/${event}/line/entry`);
        if (entry.status === 200) return true;
      }
      if (place.phase === 'inside') return true;
      if (place.phase === 'none' && !place.paused) await this.call('POST', `/events/${event}/line`);
      if (place.soldOut && Date.now() > opensAt && !(await seatsReturn())) return false;
    }
  }

  async choose() {
    const left = new AbortController();
    const { body: seats } = await this.call('GET', `/events/${event}/seats`);
    const room = new Map(seats.map((seat) => [seat.id, seat]));
    const watching = this.watchRoom(room, left.signal).catch(() => {});
    try {
      return await this.reserve(room);
    } finally {
      left.abort();
      await watching;
    }
  }

  async watchRoom(room, left) {
    for await (const update of this.follow('rooms', left)) {
      if (update.complete) for (const seat of room.values()) seat.status = 'available';
      for (const { id, status } of update.seats) room.get(id).status = status;
    }
  }

  async reserve(room) {
    let priceType = Math.random() < 0.45 ? 'half' : 'full';
    const party = 1 + Math.floor(Math.random() * 4);
    for (let attempt = 0; attempt < 40; attempt++) {
      const chosen = chooseTogether([...room.values()], party);
      if (!chosen) return null;
      await sleep(1_000 + Math.random() * 3_000);
      const { status, body } = await this.call('POST', `/events/${event}/reservation`, {
        seats: chosen.map(({ id }) => ({ seatId: id, priceType })),
      });
      if (status === 200 || status === 201) return body;
      if (body?.code === 'seats_taken') answers.disputes++;
      else if (body?.code === 'full_price_sold_out') priceType = 'half';
      else if (body?.code === 'half_price_sold_out') priceType = 'full';
      else if (body?.code === 'turn_required') return null;
      else throw new Error(`the reservation was refused: ${status} ${body?.code}`);
    }
    return null;
  }

  async pay() {
    await sleep(1_000 + Math.random() * 4_000);
    const scenario = Math.random() < 0.08 ? 'decline' : 'approve';
    const key = { 'Idempotency-Key': randomUUID() };
    const started = await this.call(
      'POST',
      `/events/${event}/reservation/payment`,
      { buyerName: 'Synthetic Buyer', scenario },
      key,
    );
    if (started.status !== 202) return started.body?.code === 'reservation_expired' ? 'expired' : `refused ${started.body?.code}`;
    while (Date.now() < giveUpAt) {
      await sleep(1_000);
      const { body: order } = await this.call('GET', `/orders/${started.body.id}`);
      if (order.status === 'paid') {
        bought.push(...order.seats.map(({ seatId, ticketCode }) => ({ seatId, ticketCode })));
        return 'paid';
      }
      if (order.status !== 'paying') {
        if (order.status === 'reserved') await this.call('DELETE', `/events/${event}/reservation`);
        return 'declined';
      }
    }
    return 'without an answer';
  }

  async visit() {
    await sleep(Math.random() * arrivalTime);
    await this.call('POST', '/buyer-session');
    await this.call('POST', `/events/${event}/line`);
    count.arrived++;
    count.waiting++;
    const entered = await this.waitForTurn();
    count.waiting--;
    if (!entered) return void count.soldOut++;

    count.inside++;
    try {
      if (!(await this.choose())) {
        await this.call('DELETE', `/events/${event}/line`);
        return void count.soldOut++;
      }
      const result = await this.pay();
      if (result === 'paid') count.paid++;
      else if (result === 'declined' || result === 'expired') count.declined++;
      else throw new Error(`the payment ended ${result}`);
    } finally {
      count.inside--;
    }
  }
}

// Somebody in the line waits some seconds for seats that return from refused payments.
let lastLook = { at: 0, tickets: 1 };
async function seatsReturn() {
  for (let look = 0; look < 6; look++) {
    await sleep(3_000 + Math.random() * 1_000);
    if (Date.now() - lastLook.at > 1_000) {
      lastLook = { ...lastLook, at: Date.now() };
      const { body } = await new Visitor().call('GET', `/events/${event}`);
      lastLook.tickets = body.ticketsLeft;
    }
    if (lastLook.tickets > 0) return true;
  }
  return false;
}

function chooseTogether(seats, party) {
  const free = seats.filter(({ status }) => status === 'available').slice(0, 80);
  if (free.length === 0) return null;
  const start = Math.floor(Math.random() * free.length);
  const chosen = free.slice(start, start + party);
  return chosen.filter(({ area, row }) => area === chosen[0].area && row === chosen[0].row);
}

// Only the last simulation stays on the site.
async function forgetPrevious() {
  const events = `SELECT e.id FROM events e JOIN organizers o ON o.id = e.organizer_id WHERE e.name = '${eventName}' AND o.username = 'demo'`;
  const orders = `SELECT id FROM orders WHERE event_id IN (${events})`;
  await query(`
    DELETE FROM outbox WHERE payment_id IN (SELECT id FROM payments WHERE order_id IN (${orders}));
    DELETE FROM payments WHERE order_id IN (${orders});
    DELETE FROM tickets WHERE event_id IN (${events});
    DELETE FROM seat_allocations WHERE event_id IN (${events});
    DELETE FROM order_seats WHERE order_id IN (${orders});
    DELETE FROM orders WHERE event_id IN (${events});
    DELETE FROM price_areas WHERE event_id IN (${events});
    DELETE FROM event_counters WHERE event_id IN (${events});
    DELETE FROM events WHERE id IN (${events})`);
}

async function publish() {
  const organizer = new Visitor();
  const signIn = await organizer.call('POST', '/organizer/session', {
    username: 'demo',
    password: process.env.ORGANIZER_PASSWORD,
  });
  if (signIn.status >= 300) throw new Error(`the organizer did not enter: ${signIn.body?.detail}`);
  const local = (moment) =>
    new Date(moment).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace(' ', 'T');
  for (let attempt = 0; attempt < 10; attempt++) {
    const startsAt = Date.now() + (40 + Math.random() * 300) * 24 * 60 * 60_000;
    const { status, body } = await organizer.call('PUT', `/organizer/events/${event}`, {
      roomId: harborTheater,
      name: eventName,
      artwork: 'beams',
      admissionLimit: insideAtOnce,
      salesOpenAt: local(opensAt),
      startsAt: local(startsAt),
      prices: ['Floor', 'Mezzanine', 'Balcony'].map((area) => ({ area, fullPriceCents: 10_000 })),
    });
    if (status < 300) return;
    if (status !== 409) throw new Error(`the event was not published: ${status} ${JSON.stringify(body)}`);
  }
  throw new Error('Harbor Theater has no free day for the event.');
}

async function kill(name) {
  const inNode = (...args) => run('docker', ['exec', node, 'crictl', '--timeout', '60s', ...args]);
  let containers = [];
  while (containers.length === 0) {
    const { stdout } = await inNode('ps', '-q', '--label', `io.kubernetes.container.name=${name}`);
    containers = stdout.trim().split('\n').filter(Boolean);
    if (containers.length === 0) await sleep(1_000);
  }
  await inNode('stop', '--timeout', '0', ...containers);
  console.log(`   ${timeOf(Date.now())}: killed ${name} (${containers.length} containers)`);
  return Date.now();
}

async function causeFailures() {
  let last = opensAt;
  for (const [index, name] of ['redis', 'worker', 'api', 'rabbitmq', 'postgres', 'payments', 'traefik'].entries()) {
    await sleep(Math.max(0, opensAt + 8_000 + index * 9_000 - Date.now()));
    last = await kill(name);
  }
  return last;
}

async function replaceCopies() {
  await sleep(opensAt + 5_000 - Date.now());
  await kubectl('rollout', 'restart', 'deployment/api', 'deployment/web', 'deployment/worker');
  await kubectl('rollout', 'restart', 'deployment/traefik', '--namespace', 'traefik');
  console.log(`   ${timeOf(Date.now())}: replacing every copy`);
  await kubectl('rollout', 'status', 'deployment/api', '--timeout=180s');
  await kubectl('rollout', 'status', 'deployment/traefik', '--timeout=180s', '--namespace', 'traefik');
  console.log(`   ${timeOf(Date.now())}: every copy is new`);
  return Date.now();
}

async function watchCopies(signal) {
  while (!signal.aborted) {
    const [ready, cpu] = await Promise.all([
      kubectl('get', 'deployment', 'api', '-o', 'jsonpath={.status.readyReplicas}'),
      kubectl('get', 'horizontalpodautoscaler', 'api', '-o', 'jsonpath={.status.currentMetrics[0].resource.current.averageUtilization}'),
    ]).catch(() => []);
    if (ready) copies.push({ at: Date.now(), ready: Number(ready), cpu: Number(cpu) });
    await sleep(3_000, null, { signal }).catch(() => {});
  }
}

const report = () =>
  console.log(
    `${timeOf(Date.now()).padStart(5)}: ${count.waiting} waiting, ${count.inside} inside, ${count.paid} paid, ` +
      `${count.declined} declined, ${count.soldOut} without a seat, ${copies.at(-1)?.ready ?? '?'} copies of the API ` +
      `(${copies.at(-1)?.cpu ?? '?'}% of the processor they asked for)`,
  );

async function waitForFinalStates(since) {
  const open = `SELECT count(*) FROM orders WHERE event_id = '${event}' AND status IN ('reserved', 'paying')`;
  while (Date.now() < since + 120_000) {
    if ((await query(open).catch(() => '?')) === '0') return true;
    await sleep(2_000);
  }
  return false;
}

async function inspect() {
  const number = async (sql) => Number(await query(sql));
  const ofEvent = `event_id = '${event}'`;
  const paidSeats = `FROM orders o JOIN order_seats s ON s.order_id = o.id WHERE o.${ofEvent} AND o.status = 'paid'`;
  const tickets = await number(`SELECT count(*) FROM tickets WHERE ${ofEvent}`);
  const inDatabase = new Set((await query(`SELECT code FROM tickets WHERE ${ofEvent}`)).split('\n').filter(Boolean));
  console.log(`\nIndependent check, in the database and in the tickets that the buyers received:`);
  return [
    ['seats in two paid orders', await number(`SELECT count(*) FROM (SELECT s.seat_id ${paidSeats} GROUP BY 1 HAVING count(*) > 1) d`), 0],
    ['seats received by two buyers', bought.length - new Set(bought.map(({ seatId }) => seatId)).size, 0],
    ['tickets received that the database does not have', bought.filter(({ ticketCode }) => !inDatabase.has(ticketCode)).length, 0],
    ['tickets and seats of paid orders', tickets, await number(`SELECT count(*) ${paidSeats}`)],
    ['tickets and seats marked as sold', tickets, await number(`SELECT count(*) FROM seat_allocations WHERE ${ofEvent} AND status = 'sold'`)],
    ['tickets and the counters of the event', tickets, await number(`SELECT half_taken + general_taken FROM event_counters WHERE ${ofEvent}`)],
    ['tickets in the database and with the buyers', tickets, bought.length],
    ['payments approved without a paid order', await number(`SELECT count(*) FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.${ofEvent} AND p.status = 'approved' AND o.status <> 'paid'`), 0],
    ['paid orders without one approved payment', await number(`SELECT count(*) FROM orders o WHERE o.${ofEvent} AND o.status = 'paid' AND (SELECT count(*) FROM payments p WHERE p.order_id = o.id AND p.status = 'approved') <> 1`), 0],
    ['requests of payment never sent', await number('SELECT count(*) FROM outbox'), 0],
  ].map(([name, found, expected]) => ({ name, found, expected, ok: found === expected }));
}

console.log(`${people} synthetic people, 1000 seats, ${insideAtOnce} inside at once.`);
const startCopies = Number(await kubectl('get', 'deployment', 'api', '-o', 'jsonpath={.status.readyReplicas}'));
await forgetPrevious();
await publish();
const watching = new AbortController();
const watcher = watchCopies(watching.signal);
const reporter = setInterval(report, 10_000);
const disturbances = { failures: causeFailures, update: replaceCopies };
const disturbing = disturbances[mode]?.() ?? Promise.resolve(opensAt);
const visits = await Promise.allSettled(Array.from({ length: people }, () => new Visitor().visit()));
const lastFailure = await disturbing;
clearInterval(reporter);
report();

const reachedFinal = await waitForFinalStates(Math.max(lastFailure, Date.now()));
const checks = [
  ...(await inspect()),
  { name: 'orders in a final state within 2 minutes', found: reachedFinal, expected: true, ok: reachedFinal },
];
const unfinished = visits.filter(({ status }) => status === 'rejected');
checks.push({ name: 'people who could not finish', found: unfinished.length, expected: 0, ok: unfinished.length === 0 });
const failed = [...answers.failures.values()].reduce((sum, value) => sum + value, 0);
const peak = Math.max(...copies.map(({ ready }) => ready));
checks.push({ name: 'unexpected errors of the API', found: surprises.length, expected: 0, ok: surprises.length === 0 });
if (mode !== 'failures') checks.push({ name: 'failed requests', found: failed, expected: 0, ok: failed === 0 });
for (const { name, found, expected, ok } of checks)
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}: ${found}${ok ? '' : ` (expected ${expected})`}`);
for (const reason of new Set([...surprises, ...unfinished.map(({ reason }) => reason.message)])) console.log(`       ${reason}`);

const sorted = answers.times.sort((a, b) => a - b);
const percentile = (part) => `${Math.round(sorted[Math.floor(sorted.length * part)])} ms`;
console.log(`
${bought.length} tickets for ${count.paid} buyers. ${answers.disputes} times somebody was faster.
${answers.total} requests: half in ${percentile(0.5)}, 95% in ${percentile(0.95)}, 99% in ${percentile(0.99)}.
${failed} failed and were repeated${failed ? `: ${[...answers.failures].map(([reason, times]) => `${times} ${reason}`).join(', ')}` : ''}. ${answers.reconnections} live channels opened again.
Copies of the API: ${startCopies} before, ${peak} at the most.`);

if (mode === 'rush' && peak > startCopies) {
  console.log('Waiting for the extra copies to leave...');
  const limit = Date.now() + 5 * 60_000;
  const minimum = Number(await kubectl('get', 'horizontalpodautoscaler', 'api', '-o', 'jsonpath={.spec.minReplicas}'));
  while (copies.at(-1).ready > minimum && Date.now() < limit) await sleep(3_000);
  const left = copies.at(-1).ready === minimum;
  checks.push({ ok: left });
  console.log(`${left ? 'ok    ' : 'FAILED'} the extra copies left ${timeOf(Date.now())} after the opening: ${copies.at(-1).ready} now`);
}
watching.abort();
await watcher;
process.exit(checks.every(({ ok }) => ok) ? 0 : 1);
