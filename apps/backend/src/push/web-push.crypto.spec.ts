import { encryptPushPayload, vapidKeysFromSecret } from './web-push.crypto';

// RFC 8291 Appendix A. If this drifts, browsers silently drop every push
// ("failed to decrypt"), so the vector is the guard rail.
describe('encryptPushPayload', () => {
  it('matches the RFC 8291 Appendix A test vector', () => {
    const sub = {
      p256dh:
        'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    };
    const body = encryptPushPayload(
      sub,
      Buffer.from('When I grow up, I want to be a watermelon'),
      {
        // Fixed application-server key and salt, as the RFC fixes them.
        asPrivateKey: Buffer.from(
          'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
          'base64url',
        ),
        salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'),
      },
    );
    expect(body.subarray(86).toString('base64url')).toBe(
      '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
    );
  });
});

describe('vapidKeysFromSecret', () => {
  it('derives a stable P-256 key pair from the same secret', () => {
    const a = vapidKeysFromSecret('server-secret', 'mailto:admin@example.com');
    const b = vapidKeysFromSecret('server-secret', 'mailto:admin@example.com');
    const c = vapidKeysFromSecret('another-secret', 'mailto:admin@example.com');
    expect(a.publicKey).toBe(b.publicKey);
    expect(a.publicKey).not.toBe(c.publicKey);
    expect(Buffer.from(a.publicKey, 'base64url')).toHaveLength(65);
  });
});
