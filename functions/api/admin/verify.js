import { json, fail, readJson, requireAdmin, issueCode, checkCode, codeReply, sha256, getCookie, rateLimit, adminLog } from '../../../src/lib.js';
import { totpCheck } from '../../../src/totp.js';

// Entrada do admin (vale 12 horas neste aparelho):
// - com o aplicativo autenticador ligado: código de 6 dígitos do app (ou um código de recuperação)
// - antes de ligar o app (só na primeira vez): código por SMS, e em seguida o admin obriga a ligar o app
export async function onRequestGet({ request, env }) {
  const [u, err] = await requireAdmin(env, request, { skip2fa: true });
  if (err) return err;
  const ok = await env.DB.prepare('SELECT until FROM admin_2fa WHERE token_hash = ? AND until > ?').bind(await sha256(getCookie(request, 'wl_s')), Date.now()).first();
  const t = await env.DB.prepare('SELECT enabled FROM admin_totp WHERE user_id = ?').bind(u.id).first();
  return json({ ok: true, verified: !!ok, totp: !!(t && t.enabled), name: u.name, phoneEnd: String(u.phone).slice(-4) });
}

async function pass(env, request) {
  await env.DB.prepare('INSERT OR REPLACE INTO admin_2fa (token_hash, until) VALUES (?, ?)').bind(await sha256(getCookie(request, 'wl_s')), Date.now() + 12 * 3600000).run();
}

export async function onRequestPost({ request, env }) {
  const [u, err] = await requireAdmin(env, request, { skip2fa: true });
  if (err) return err;
  const b = (await readJson(request)) || {};
  const t = await env.DB.prepare('SELECT * FROM admin_totp WHERE user_id = ?').bind(u.id).first();
  const on = !!(t && t.enabled);
  if (b.totp !== undefined || b.backup !== undefined) {
    if (!on) return fail('O aplicativo autenticador ainda não foi ativado.');
    if (!(await rateLimit(env, 'admtotp:' + u.id, 8, 900000))) return fail('Muitas tentativas. Espere 15 minutos.', 429);
    if (b.backup !== undefined) {
      const h = await sha256(String(b.backup).toUpperCase().replace(/[^A-Z0-9]/g, ''));
      const list = JSON.parse(t.backup || '[]');
      if (!list.includes(h)) return fail('Código de recuperação inválido.');
      await env.DB.prepare('UPDATE admin_totp SET backup = ? WHERE user_id = ?').bind(JSON.stringify(list.filter((x) => x !== h)), u.id).run();
      await pass(env, request);
      await adminLog(env, u.id, 'entrou com código de recuperação (restam ' + (list.length - 1) + ')', '');
      return json({ ok: true, left: list.length - 1 });
    }
    const st = await totpCheck(t.secret, b.totp, t.last_step || 0);
    if (!st) return fail('Código errado ou vencido. Confira o código de 6 dígitos de "WhiteLink Admin" no aplicativo.');
    await env.DB.prepare('UPDATE admin_totp SET last_step = ? WHERE user_id = ?').bind(st, u.id).run();
    await pass(env, request);
    return json({ ok: true });
  }
  if (on) return fail('Use o código do aplicativo autenticador.');
  if (b.codeId) {
    const c = await checkCode(env, b.codeId, b.code, 'admin');
    if (!c.ok) return fail(c.error);
    if (JSON.parse(c.row.payload).userId !== u.id) return fail('Código inválido.');
    await pass(env, request);
    return json({ ok: true });
  }
  if (!(await rateLimit(env, 'adm2fa:' + u.id, 6, 3600000))) return fail('Muitos códigos. Tente em 1 hora.', 429);
  const issued = await issueCode(env, u.phone, 'admin', { userId: u.id });
  return json(codeReply(issued, { phoneEnd: String(u.phone).slice(-4) }));
}
