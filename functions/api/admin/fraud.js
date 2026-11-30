import { json, requireAdmin, ipNet } from '../../../src/lib.js';

// Antifraude: testes negados, clientes bloqueados, pagamentos bloqueados, celulares com muitos códigos
export async function onRequestGet({ request, env }) {
  const [, err] = await requireAdmin(env, request);
  if (err) return err;
  const now = Date.now(), DAY = 86400000;
  const KIND = { email: 'e-mail', phone: 'celular', instagram: 'Instagram', device: 'aparelho' };
  const log = await env.DB.prepare(
    `SELECT f.id, f.kind, f.detail, f.ip, f.created_at, u.id AS uid, u.name, u.handle FROM fraud_log f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.id DESC LIMIT 100`).all();
  const blocked = await env.DB.prepare("SELECT id, name, email, handle, created_at FROM users WHERE status = 'bloqueado' ORDER BY id DESC LIMIT 100").all();
  const badOrders = await env.DB.prepare("SELECT o.code, o.cents, o.note, o.created_at, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.status = 'bloqueado' ORDER BY o.id DESC LIMIT 50").all();
  const ss = await env.DB.prepare("SELECT DISTINCT ip, user_id FROM sessions WHERE created_at > ? AND ip <> '0.0.0.0' LIMIT 5000").bind(now - 7 * DAY).all();
  const byNet = new Map();
  for (const x of ss.results || []) { const k = ipNet(x.ip); if (!k) continue; if (!byNet.has(k)) byNet.set(k, new Set()); byNet.get(k).add(x.user_id); }
  const sameIp = { results: [...byNet].filter(([, s]) => s.size >= 3).map(([ip, s]) => ({ ip, n: s.size })).sort((a, b) => b.n - a.n).slice(0, 20) };
  const trials = await env.DB.prepare('SELECT COUNT(*) AS n FROM trial_registry WHERE kind = ?').bind('email').first();
  const errs = await env.DB.prepare("SELECT detail, COUNT(*) AS n FROM fraud_log WHERE kind = 'cadastro_erro' AND created_at > ? GROUP BY detail ORDER BY n DESC LIMIT 20").bind(now - 7 * DAY).all();
  return json({
    signupErrors: errs.results || [],
    ok: true, trialsGiven: trials.n,
    suspicious: (log.results || []).filter((x) => x.kind === 'ip_suspeito').map((x) => ({ uid: x.uid, name: x.name, handle: x.handle, why: 'Mesma internet de ' + x.detail + (x.detail === '1' ? ' outro teste' : ' outros testes') + ' em 24h', at: x.created_at })),
    denied: (log.results || []).filter((x) => x.kind === 'trial_negado').map((x) => ({ uid: x.uid, name: x.name, handle: x.handle, why: 'Mesmo ' + (KIND[x.detail] || x.detail) + ' de um teste anterior', at: x.created_at })),
    blocked: blocked.results || [], badOrders: badOrders.results || [], sameIp: sameIp.results || []
  });
}
