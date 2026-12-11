const BASE = 'http://localhost:5000/api';

async function call(path, method = 'GET', body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} failed: ${JSON.stringify(data)}`);
  return data;
}

async function main() {
  const tag = Date.now().toString().slice(-6);

  const a = await call('/auth/register', 'POST', {
    username: `alice_${tag}`,
    name: 'Alice Test',
    email: `alice_${tag}@test.com`,
    password: 'password123',
  });
  const b = await call('/auth/register', 'POST', {
    username: `bob_${tag}`,
    name: 'Bob Test',
    email: `bob_${tag}@test.com`,
    password: 'password123',
  });
  console.log('Registered 2 users');

  // Alice and Bob about 110 m apart
  await call('/radar/visibility', 'PUT', { visible: true, latitude: 28.6139, longitude: 77.209 }, a.token);
  await call('/radar/visibility', 'PUT', { visible: true, latitude: 28.6149, longitude: 77.209 }, b.token);
  console.log('Both visible');

  const nearby = await call('/radar/nearby', 'GET', undefined, a.token);
  console.log('Alice sees:', JSON.stringify(nearby, null, 2));

  await call('/radar/visibility', 'PUT', { visible: false }, a.token);
  const hidden = await call('/radar/nearby', 'GET', undefined, a.token);
  console.log('Alice hidden, sees:', JSON.stringify(hidden));
}

main().catch((err) => console.error(err.message));