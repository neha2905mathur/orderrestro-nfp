// Web Push payload encryption (RFC 8291) and VAPID request signing
// (RFC 8292), written against node:crypto so the server needs no extra
// dependency. The algorithm is validated against the RFC 8291 Appendix A
// test vector in web-push.crypto.spec.ts.
import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';

const b64url = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');
const unb64url = (s: string) => Buffer.from(s, 'base64url');
const hmac = (key: Buffer, data: Buffer) =>
  createHmac('sha256', key).update(data).digest();

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidKeys {
  /** base64url uncompressed P-256 public key (65 bytes) - handed to browsers. */
  publicKey: string;
  /** P-256 private key used to sign the VAPID JWT. */
  privateKey: KeyObject;
  /** "mailto:" or "https:" contact for the push service operator. */
  subject: string;
}

/** Deterministic VAPID key pair from a server secret, so the key survives
 * restarts and redeploys without extra configuration or a key file. */
export function vapidKeysFromSecret(secret: string, subject: string): VapidKeys {
  const scalar = Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(secret, 'utf8'),
      Buffer.from('anshul-software-webpush', 'utf8'),
      Buffer.from('vapid-p256-v1', 'utf8'),
      32,
    ),
  );
  return vapidKeysFromScalar(scalar, subject);
}

export function vapidKeysFromScalar(scalar: Buffer, subject: string): VapidKeys {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(scalar);
  const pub = ecdh.getPublicKey(); // 0x04 || X (32) || Y (32)
  const privateKey = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: b64url(scalar),
      x: b64url(pub.subarray(1, 33)),
      y: b64url(pub.subarray(33, 65)),
    },
    format: 'jwk',
  });
  return { publicKey: b64url(pub), privateKey, subject };
}

/** "Authorization" header value for one push service endpoint. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys): string {
  const aud = new URL(endpoint).origin;
  const header = b64url(
    Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8'),
  );
  const claims = b64url(
    Buffer.from(
      JSON.stringify({
        aud,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: keys.subject,
      }),
      'utf8',
    ),
  );
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`, 'utf8'), {
    key: keys.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${keys.publicKey}`;
}

/**
 * Encrypts one push message for one subscription using the aes128gcm content
 * encoding (RFC 8188 + RFC 8291). Returns the request body: the 86-byte
 * header (salt, record size, key id) followed by the AEAD ciphertext.
 */
export function encryptPushPayload(
  sub: Pick<PushSubscriptionRecord, 'p256dh' | 'auth'>,
  plaintext: Buffer,
  // Only the RFC test vector pins these; production always uses fresh values.
  fixed?: { asPrivateKey?: Buffer; salt?: Buffer },
): Buffer {
  const uaPublic = unb64url(sub.p256dh);
  const authSecret = unb64url(sub.auth);
  if (uaPublic.length !== 65) throw new Error('p256dh is not a P-256 point');
  if (authSecret.length !== 16) throw new Error('auth secret is not 16 bytes');

  const salt = fixed?.salt ?? randomBytes(16);
  const ecdh = createECDH('prime256v1');
  if (fixed?.asPrivateKey) ecdh.setPrivateKey(fixed.asPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'),
    uaPublic,
    asPublic,
  ]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(
    prk,
    Buffer.concat([
      Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'),
      Buffer.from([1]),
    ]),
  ).subarray(0, 16);
  const nonce = hmac(
    prk,
    Buffer.concat([
      Buffer.from('Content-Encoding: nonce\0', 'utf8'),
      Buffer.from([1]),
    ]),
  ).subarray(0, 12);

  // 0x02 marks the final (and only) record.
  const padded = Buffer.concat([plaintext, Buffer.from([2])]);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(padded),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096, 0);
  const header = Buffer.concat([
    salt,
    recordSize,
    Buffer.from([asPublic.length]),
    asPublic,
  ]);
  return Buffer.concat([header, ciphertext]);
}
