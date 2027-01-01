import { setTimeout as sleep } from 'node:timers/promises';

const [people = '20', address = 'http://localhost:4100', event = '0e000000-0000-4000-8000-000000000004'] =
  process.argv.slice(2);
const line = `${address}/api/v1/events/${event}/line`;
const secondsInside = 8;
const count = { waiting: 0, inside: 0, left: 0 };

async function call(cookie, path = '', method = 'POST') {
  const response = await fetch(line + path, { method, headers: { Cookie: cookie } });
  return response.status === 204 ? null : response.json();
}

async function visit() {
  const session = await fetch(`${address}/api/v1/buyer-session`, { method: 'POST' });
  const cookie = session.headers.getSetCookie()[0].split(';')[0];
  let place = await call(cookie);
  if (place.code) throw new Error(place.detail);
  count.waiting++;
  while (place.phase !== 'called') {
    await sleep(1_000);
    place = await call(cookie, '', 'GET');
    if (place.phase === 'none') place = await call(cookie);
  }
  await call(cookie, '/entry');
  count.waiting--;
  count.inside++;
  await sleep(secondsInside * 1_000 * (0.5 + Math.random()));
  await call(cookie, '', 'DELETE');
  count.inside--;
  count.left++;
}

const report = setInterval(
  () => console.log(`${count.waiting} waiting, ${count.inside} inside, ${count.left} already left`),
  2_000,
);
const visits = await Promise.allSettled(Array.from({ length: Number(people) }, visit));
clearInterval(report);
const failures = visits.filter(({ status }) => status === 'rejected');
if (failures.length > 0) console.error(`${failures.length} people could not continue: ${failures[0].reason.message}`);
console.log(`${count.left} of ${people} synthetic people went through the line.`);
process.exitCode = failures.length > 0 ? 1 : 0;
