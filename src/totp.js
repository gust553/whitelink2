// Código de 6 dígitos do aplicativo autenticador (TOTP, RFC 6238): Google Authenticator, Microsoft Authenticator, Authy…
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function b32encode(bytes) {
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function b32decode(s) {
  s = String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0; const out = [];
  for (const ch of s) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export function newSecret() { return b32encode(crypto.getRandomValues(new Uint8Array(20))); }
export async function totpAt(secret, step) {
  const key = await crypto.subtle.importKey('raw', b32decode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new Uint8Array(8); let x = step;
  for (let i = 7; i >= 0; i--) { msg[i] = x & 255; x = Math.floor(x / 256); }
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, '0');
}
// Confere o código (aceita 30s antes/depois por diferença de relógio). Devolve o "passo" usado (para não aceitar o mesmo código 2 vezes) ou 0.
export async function totpCheck(secret, code, lastStep = 0, now = Date.now()) {
  code = String(code || '').replace(/\D/g, '');
  if (code.length !== 6) return 0;
  const cur = Math.floor(now / 30000);
  for (const st of [cur, cur - 1, cur + 1]) {
    if (st <= lastStep) continue;
    if ((await totpAt(secret, st)) === code) return st;
  }
  return 0;
}
export function otpauthUri(secret, account) {
  return 'otpauth://totp/' + encodeURIComponent('WhiteLink Admin:' + account) + '?secret=' + secret + '&issuer=' + encodeURIComponent('WhiteLink Admin') + '&algorithm=SHA1&digits=6&period=30';
}
