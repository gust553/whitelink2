import { json, fail, readJson, cleanEmail, cleanPhone, cleanHandle, cleanInstagram, cleanText, passwordOk,
  hashPassword, issueCode, codeReply, rateLimit, clientIp } from '../../../src/lib.js';

// Passo 1 do cadastro: confere os dados e manda o código por SMS
export async function onRequestPost({ request, env, waitUntil }) {
  // guarda o motivo do erro (sem dados pessoais) para o admin ver onde as pessoas travam
  const bad = (msg, status) => {
    const p = env.DB.prepare('INSERT INTO fraud_log (kind, user_id, detail, ip, created_at) VALUES (?, NULL, ?, ?, ?)')
      .bind('cadastro_erro', msg, '', Date.now()).run().catch(() => {});
    if (waitUntil) waitUntil(p);
    return fail(msg, status);
  };
  const b = await readJson(request);
  if (!b) return fail('Dados inválidos.');
  const name = cleanText(b.name, 60);
  const email = cleanEmail(b.email);
  const phone = cleanPhone(b.phone);
  const handle = cleanHandle(b.handle);
  const igRaw = String(b.instagram || '').trim();
  const instagram = igRaw ? cleanInstagram(igRaw) : '';
  if (name.length < 2) return bad('Escreva seu nome.');
  if (!email) return bad('E-mail inválido.');
  if (!phone) return bad('Celular inválido. Use DDD + número, ex.: (11) 99999-9999.');
  if (igRaw && !instagram) return bad('@ do Instagram inválido. Deixe em branco se preferir.');
  if (!handle) return bad('Endereço inválido. Use de 3 a 30 letras, números, ponto ou _.');
  if (!passwordOk(b.password)) return bad('A senha precisa ter pelo menos 8 caracteres, com letras e números.');
  if (!b.terms) return bad('Aceite os Termos de uso e a Política de privacidade.');

  const ip = clientIp(request);
  if (!(await rateLimit(env, 'signup-ip:' + ip, 8, 3600000))) return bad('Muitas tentativas. Tente de novo mais tarde.', 429);
  if (!(await rateLimit(env, 'signup-phone:' + phone, 4, 3600000))) return bad('Muitos códigos para este celular. Tente de novo em 1 hora.', 429);

  const dup = await env.DB.prepare('SELECT email, phone, handle FROM users WHERE email = ? OR phone = ? OR handle = ?')
    .bind(email, phone, handle).first();
  if (dup) {
    if (dup.email === email) return bad('Este e-mail já tem conta. Entre ou recupere a senha.');
    if (dup.phone === phone) return bad('Este celular já tem conta. Entre ou recupere a senha.');
    return bad('Esse endereço já está em uso. Escolha outro.');
  }
  if (await env.DB.prepare('SELECT 1 AS x FROM pages WHERE handle = ?').bind(handle).first()) return bad('Esse endereço já está em uso. Escolha outro.');

  const pw = await hashPassword(String(b.password));
  const issued = await issueCode(env, phone, 'signup', {
    name, email, phone, handle, instagram, hash: pw.hash, salt: pw.salt,
    ref: cleanText(b.ref, 30).toUpperCase()
  });
  return json(codeReply(issued, { phoneEnd: phone.slice(-4) }));
}
