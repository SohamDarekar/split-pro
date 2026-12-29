/**
 * Stand-ins for the outside services that signing in needs: a mail server that keeps what it is
 * sent, and an OpenID Connect provider that believes whoever the browser says it is.
 *
 *   node tests/e2e/services.mjs <http port> <smtp port>
 */
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';

const [httpPort = 3177, smtpPort = 3178] = process.argv.slice(2).map(Number);
const issuer = `http://localhost:${httpPort}`;

const mails = [];

const decode = (text) =>
  text
    // SMTP doubles a dot at the start of a line
    .replace(/^\.\./gm, '.')
    .replace(/=\r\n/g, '')
    .replace(/=([\dA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

const receive = (message) => {
  const [head] = message.split('\r\n\r\n');
  mails.push({
    to: /^To: (.*)$/im.exec(head)?.[1],
    subject: /^Subject: (.*)$/im.exec(head)?.[1],
    text: decode(message.slice(head.length)),
  });
};

net
  .createServer((socket) => {
    let buffer = '';
    let inMessage = false;
    const reply = (line) => socket.write(`${line}\r\n`);
    socket.on('error', () => socket.destroy());
    reply('220 test');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      for (;;) {
        const end = buffer.indexOf(inMessage ? '\r\n.\r\n' : '\r\n');
        if (-1 === end) {
          return;
        }
        const part = buffer.slice(0, end);
        buffer = buffer.slice(end + (inMessage ? 5 : 2));
        if (inMessage) {
          inMessage = false;
          receive(part);
          reply('250 ok');
        } else if (/^EHLO/i.test(part)) {
          reply('250-test');
          reply('250 AUTH PLAIN');
        } else if (/^AUTH/i.test(part)) {
          reply('235 ok');
        } else if (/^DATA/i.test(part)) {
          inMessage = true;
          reply('354 go');
        } else if (/^QUIT/i.test(part)) {
          reply('221 bye');
          socket.end();
        } else {
          reply('250 ok');
        }
      }
    });
  })
  .listen(smtpPort);

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const codes = new Map();
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sign = (claims) => {
  const content = `${encode({ alg: 'RS256', kid: 'test' })}.${encode(claims)}`;
  return `${content}.${createSign('RSA-SHA256').update(content).sign(privateKey, 'base64url')}`;
};

const routes = {
  '/': () => ({ status: 'ok' }),
  '/mails': ({ url }) => mails.filter(({ to }) => to === url.searchParams.get('to')),
  '/.well-known/openid-configuration': () => ({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ['code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
  }),
  '/jwks': () => ({
    keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test', use: 'sig', alg: 'RS256' }],
  }),
  '/authorize': ({ url, req, res }) => {
    const identity = /test-identity=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const code = randomUUID();
    codes.set(code, {
      ...JSON.parse(Buffer.from(identity, 'base64url').toString()),
      nonce: url.searchParams.get('nonce') ?? undefined,
      aud: url.searchParams.get('client_id'),
    });
    const target = new URL(url.searchParams.get('redirect_uri'));
    target.searchParams.set('code', code);
    target.searchParams.set('state', url.searchParams.get('state') ?? '');
    res.writeHead(302, { Location: target.toString() }).end();
  },
  '/token': ({ body }) => {
    const now = Math.floor(Date.now() / 1000);
    const claims = codes.get(new URLSearchParams(body).get('code'));
    return {
      access_token: 'test',
      token_type: 'Bearer',
      expires_in: 300,
      id_token: sign({ iss: issuer, iat: now, exp: now + 300, ...claims }),
    };
  },
};

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const route = routes[url.pathname];
    if (!route) {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of req) {
      body += chunk;
    }
    const result = route({ url, req, res, body });
    if (result) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
    }
  })
  .listen(httpPort);
