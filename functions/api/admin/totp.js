import { json, fail, readJson, requireAdmin, rateLimit, adminLog, sha256 } from '../../../src/lib.js';
import { newSecret, totpCheck, otpauthUri } from '../../../src/totp.js';
import { qrSvg } from '../../../src/qr.js';

// Aplicativo autenticador do admin: ativar, trocar de celular e gerar códigos de recuperação
export async function onRequestGet({ request, env }) {
  const [u, err] = await requireAdmin(env, request, { allowNoTotp: true });
  if (err) return err;
  const t = await env.DB.prepare('SELECT enabled, enabled_at, backup FROM admin_totp WHERE user_id = ?').bind(u.id).first();
  return json({ ok: true, enabled: !!(t && t.enabled), since: (t && t.enabled_at) || 0, backupLeft: t ? JSON.parse(t.backup || '[]').length : 0 });
}

function backupCodes() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 8 }, () => { const r = crypto.getRandomValues(new Uint8Array(8)); let s = ''; for (const x of r) s += A[x % A.length]; return s.slice(0, 4) + '-' + s.slice(4); });
}

export async function onRequestPost({ request, env }) {
  const [u, err] = await requireAdmin(env, request, { allowNoTotp: true });
  if (err) return err;
  const b = (await readJson(request)) || {};
  let t = await env.DB.prepare('SELECT * FROM admin_totp WHERE user_id = ?').bind(u.id).first();
  const on = !!(t && t.enabled);
  // com o app já ligado, qualquer mudança pede o código atual
  const needCurrent = async () => {
    if (!on) return null;
    if (!(await rateLimit(env, 'admtotp:' + u.id, 8, 900000))) return fail('Muitas tentativas. Espere 15 minutos.', 429);
    const st = await totpCheck(t.secret, b.current, t.last_step || 0);
    if (!st) return fail('Digite o código atual do aplicativo para confirmar.');
    await env.DB.prepare('UPDATE admin_totp SET last_step = ? WHERE user_id = ?').bind(st, u.id).run();
    t.last_step = st;
    return null;
  };
  if (b.action === 'start') {
    const e = await needCurrent(); if (e) return e;
    const secret = newSecret();
    await env.DB.prepare('INSERT INTO admin_totp (user_id, pending) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET pending = excluded.pending').bind(u.id, secret).run();
    const uri = otpauthUri(secret, u.email);
    return json({ ok: true, secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr: qrSvg(uri, 220) });
  }
  if (b.action === 'confirm') {
    if (!t || !t.pending) return fail('Comece de novo: toque em "Gerar QR code".');
    if (!(await rateLimit(env, 'admtotp:' + u.id, 8, 900000))) return fail('Muitas tentativas. Espere 15 minutos.', 429);
    const st = await totpCheck(t.pending, b.code, 0);
    if (!st) return fail('Código errado. Confira se escaneou o QR certo e digite o código que aparece agora no app.');
    const codes = backupCodes();
    const hashes = []; for (const c of codes) hashes.push(await sha256(c.replace('-', '')));
    await env.DB.prepare('UPDATE admin_totp SET secret = pending, pending = NULL, enabled = 1, last_step = ?, backup = ?, enabled_at = ? WHERE user_id = ?').bind(st, JSON.stringify(hashes), Date.now(), u.id).run();
    await adminLog(env, u.id, on ? 'trocou o celular do autenticador' : 'ativou o aplicativo autenticador', '');
    return json({ ok: true, backup: codes });
  }
  if (b.action === 'backup') {
    if (!on) return fail('Ative o aplicativo primeiro.');
    const e = await needCurrent(); if (e) return e;
    const codes = backupCodes();
    const hashes = []; for (const c of codes) hashes.push(await sha256(c.replace('-', '')));
    await env.DB.prepare('UPDATE admin_totp SET backup = ? WHERE user_id = ?').bind(JSON.stringify(hashes), u.id).run();
    await adminLog(env, u.id, 'gerou novos códigos de recuperação', '');
    return json({ ok: true, backup: codes });
  }
  return fail('Pedido inválido.');
}
