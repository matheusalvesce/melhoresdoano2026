// Vercel Serverless Function — TODAS as operações privilegiadas passam por aqui.
// A chave service_role vive somente nas variáveis de ambiente do servidor.
import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ADMIN_PIN = process.env.ADMIN_PIN;
const SECRET =
  process.env.ADMIN_TOKEN_SECRET ||
  crypto.createHash('sha256').update(`fa26|${SERVICE_KEY || ''}|${ADMIN_PIN || ''}`).digest('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const BUCKET = 'photos';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (m) => new HttpError(400, m);

let _db;
const db = () => (_db ||= createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }));
const q = async (promise) => {
  const { data, error } = await promise;
  if (error) throw bad(error.message);
  return data;
};

// ---------- sessão do admin (token assinado, sem estado) ----------
const sign = () => {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
};
const verify = (token) => {
  try {
    const [body, sig] = String(token || '').split('.');
    const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
    const a = Buffer.from(sig || '');
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    return JSON.parse(Buffer.from(body, 'base64url').toString()).exp > Date.now();
  } catch {
    return false;
  }
};

const attempts = new Map(); // limitação simples de tentativas de PIN por IP
function login(req, body) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'x').split(',')[0].trim();
  const now = Date.now();
  const rec = (attempts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (rec.length >= 8) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.');
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  if (!crypto.timingSafeEqual(h(body.pin ?? ''), h(ADMIN_PIN))) {
    rec.push(now);
    attempts.set(ip, rec);
    throw new HttpError(401, 'PIN incorreto');
  }
  attempts.delete(ip);
  return { token: sign() };
}

// ---------- helpers ----------
const FORWARD = { waiting: 'nominating', nominating: 'nominations_closed', nominations_closed: 'voting', voting: 'voting_closed' };
const BACK = { nominating: 'waiting', nominations_closed: 'nominating', voting: 'nominations_closed', voting_closed: 'voting', awaiting_reveal: 'voting_closed' };
const PRE_VOTING = ['waiting', 'nominating', 'nominations_closed'];

const getCat = (id) => q(db().from('categories').select('*').eq('id', id).single());
const getOpt = (id) => q(db().from('options').select('*').eq('id', id).single());
const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`;
const removeFiles = async (paths) => {
  const list = paths.filter(Boolean);
  if (list.length) await db().storage.from(BUCKET).remove(list).catch(() => {});
};
async function assertEditable(categoryId) {
  const cat = await getCat(categoryId);
  if (!PRE_VOTING.includes(cat.stage)) throw bad('Depois de abrir a votação as alternativas não podem mais ser alteradas.');
  return cat;
}
async function setCeremony(patch, { bump = true } = {}) {
  const cur = await q(db().from('ceremony').select('*').eq('id', 1).single());
  return q(
    db().from('ceremony')
      .update({ ...patch, nonce: bump ? cur.nonce + 1 : cur.nonce, updated_at: new Date().toISOString() })
      .eq('id', 1).select().single()
  );
}

// ---------- ações ----------
const actions = {
  async snapshot() {
    const d = db();
    const [categories, options, participants, votes, results, ceremony] = await Promise.all([
      q(d.from('categories').select('*').order('position')),
      q(d.from('options').select('*').order('created_at')),
      q(d.from('participants').select('*').order('created_at')),
      q(d.from('votes').select('category_id,option_id,participant_id')),
      q(d.from('results').select('*')),
      q(d.from('ceremony').select('*').eq('id', 1).single()),
    ]);
    const counts = {}, voters = {}, cast = {};
    for (const v of votes) {
      counts[v.option_id] = (counts[v.option_id] || 0) + 1;
      voters[v.category_id] = (voters[v.category_id] || 0) + 1;
      cast[v.participant_id] = (cast[v.participant_id] || 0) + 1;
    }
    return {
      categories,
      options: options.map((o) => ({ ...o, votes: counts[o.id] || 0 })),
      participants: participants.map((p) => ({ ...p, votes_cast: cast[p.id] || 0 })),
      voters,
      results,
      ceremony,
    };
  },

  // ----- categorias -----
  async 'category.save'(b) {
    const name = String(b.name || '').trim().slice(0, 80);
    if (!name) throw bad('Informe o nome da categoria');
    const type = b.type;
    if (!['list', 'free', 'gallery'].includes(type)) throw bad('Tipo de categoria inválido');
    const row = {
      name,
      description: String(b.description || '').trim().slice(0, 300) || null,
      type,
      allow_participant_options: type === 'free' ? true : type === 'list' ? !!b.allow_participant_options : false,
      allow_photos: type === 'gallery' ? b.allow_photos !== false : false,
      show_vote_count: b.show_vote_count !== false,
    };
    if (b.cover_url !== undefined) {
      if (b.cover_url && !String(b.cover_url).startsWith(publicUrl(''))) throw bad('Imagem de capa inválida');
      row.cover_url = b.cover_url || null;
      row.cover_path = b.cover_url ? b.cover_path || null : null;
    }
    if (b.id) {
      const cur = await getCat(b.id);
      if (cur.type !== type && cur.stage !== 'waiting') throw bad('O tipo só pode mudar antes de abrir as indicações');
      if (b.cover_url !== undefined && cur.cover_path && cur.cover_path !== row.cover_path) await removeFiles([cur.cover_path]);
      return q(db().from('categories').update(row).eq('id', b.id).select().single());
    }
    const last = await q(db().from('categories').select('position').order('position', { ascending: false }).limit(1));
    row.position = (last[0]?.position ?? -1) + 1;
    return q(db().from('categories').insert(row).select().single());
  },

  async 'category.delete'(b) {
    const cat = await getCat(b.id);
    const opts = await q(db().from('options').select('image_path').eq('category_id', b.id));
    await removeFiles([cat.cover_path, ...opts.map((o) => o.image_path)]);
    await q(db().from('categories').delete().eq('id', b.id));
    return true;
  },

  async 'category.reorder'(b) {
    if (!Array.isArray(b.ids)) throw bad('Lista inválida');
    await Promise.all(b.ids.map((id, i) => q(db().from('categories').update({ position: i }).eq('id', id))));
    return true;
  },

  async 'category.setStage'(b) {
    const cat = await getCat(b.id);
    const to = b.to;
    if (to !== FORWARD[cat.stage] && to !== BACK[cat.stage]) throw bad('Transição de etapa não permitida');
    const d = db();
    if (to === 'voting' && cat.stage === 'nominations_closed') {
      const opts = await q(d.from('options').select('status').eq('category_id', cat.id));
      if (opts.some((o) => o.status === 'pending'))
        throw bad('Há indicações em análise. Aprove, una ou rejeite todas antes de abrir a votação.');
      if (opts.filter((o) => o.status === 'approved').length < 2)
        throw bad('É preciso ter pelo menos 2 alternativas aprovadas para abrir a votação.');
    }
    if (cat.stage === 'voting' && to === 'nominations_closed') {
      const v = await q(d.from('votes').select('id').eq('category_id', cat.id).limit(1));
      if (v.length) throw bad('Já existem votos: não é possível voltar para as indicações.');
    }
    if (cat.stage === 'awaiting_reveal' && to === 'voting_closed') {
      await q(d.from('results').delete().eq('category_id', cat.id));
    }
    return q(d.from('categories').update({ stage: to }).eq('id', cat.id).select().single());
  },

  // Apuração: consolida os votos do banco. Empate => admin decide.
  async 'category.tally'(b) {
    const cat = await getCat(b.id);
    if (!['voting_closed', 'awaiting_reveal'].includes(cat.stage)) throw bad('Encerre a votação antes de apurar');
    const d = db();
    const opts = await q(d.from('options').select('id,label,image_url').eq('category_id', cat.id).eq('status', 'approved'));
    const votes = await q(d.from('votes').select('option_id').eq('category_id', cat.id));
    if (!votes.length) throw bad('Nenhum voto foi registrado nesta categoria');
    const counts = {};
    for (const v of votes) counts[v.option_id] = (counts[v.option_id] || 0) + 1;
    const tally = opts
      .map((o) => ({ option_id: o.id, label: o.label, votes: counts[o.id] || 0 }))
      .sort((a, c) => c.votes - a.votes);
    const max = tally[0].votes;
    const leaders = tally.filter((t) => t.votes === max).map((t) => t.option_id);
    const tie = leaders.length > 1;
    const result = await q(
      d.from('results').upsert({
        category_id: cat.id,
        tally,
        total_votes: votes.length,
        is_tie: tie,
        tied_option_ids: tie ? leaders : [],
        winner_option_id: tie ? null : leaders[0],
        decided_manually: false,
        computed_at: new Date().toISOString(),
      }).select().single()
    );
    await q(d.from('categories').update({ stage: 'awaiting_reveal' }).eq('id', cat.id));
    return result;
  },

  // Desempate / definição manual do vencedor
  async 'category.setWinner'(b) {
    const cat = await getCat(b.id);
    if (cat.stage !== 'awaiting_reveal') throw bad('O vencedor só pode ser definido após a apuração e antes da revelação');
    const opt = await getOpt(b.option_id);
    if (opt.category_id !== cat.id || opt.status !== 'approved') throw bad('Alternativa inválida');
    return q(db().from('results').update({ winner_option_id: opt.id, decided_manually: true }).eq('category_id', cat.id).select().single());
  },

  // ----- alternativas / moderação -----
  async 'option.save'(b) {
    const label = String(b.label || '').trim().slice(0, 80);
    if (!label) throw bad('Informe o texto da alternativa');
    if (b.id) {
      const cur = await getOpt(b.id);
      await assertEditable(cur.category_id);
      return q(db().from('options').update({ label }).eq('id', b.id).select().single());
    }
    const cat = await assertEditable(b.category_id);
    if (cat.type === 'gallery') throw bad('Em galerias as imagens são enviadas pelos participantes');
    const exists = await q(db().from('options').select('id,norm').eq('category_id', cat.id).in('status', ['approved', 'pending']));
    const n = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    if (exists.some((o) => o.norm === n)) throw bad('Essa alternativa já existe');
    return q(db().from('options').insert({ category_id: cat.id, label, author_name: 'Organização', status: 'approved' }).select().single());
  },

  async 'option.setStatus'(b) {
    if (!['approved', 'rejected'].includes(b.status)) throw bad('Status inválido');
    const cur = await getOpt(b.id);
    await assertEditable(cur.category_id);
    return q(db().from('options').update({ status: b.status, merged_into: null }).eq('id', b.id).select().single());
  },

  async 'option.merge'(b) {
    const a = await getOpt(b.id);
    const t = await getOpt(b.into);
    if (a.id === t.id || a.category_id !== t.category_id) throw bad('Unificação inválida');
    await assertEditable(a.category_id);
    return q(db().from('options').update({ status: 'merged', merged_into: t.id }).eq('id', a.id).select().single());
  },

  async 'option.delete'(b) {
    const cur = await getOpt(b.id);
    await assertEditable(cur.category_id);
    await removeFiles([cur.image_path]);
    await q(db().from('options').delete().eq('id', b.id));
    return true;
  },

  // ----- participantes -----
  async 'participant.delete'(b) {
    const { error } = await db().auth.admin.deleteUser(b.id);
    if (error) throw bad(error.message);
    await db().from('participants').delete().eq('id', b.id);
    return true;
  },

  // ----- upload de capa (URL assinada) -----
  async 'upload.sign'(b) {
    const ext = ['jpg', 'png', 'webp'].includes(b.ext) ? b.ext : 'jpg';
    const path = `covers/${crypto.randomUUID()}.${ext}`;
    const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
    if (error) throw bad(error.message);
    return { path, token: data.token, publicUrl: publicUrl(path) };
  },

  // ----- cerimônia -----
  async 'ceremony.start'() {
    return setCeremony({ status: 'running', scene: 'opening', category_id: null, reveal: null });
  },
  async 'ceremony.showCategory'(b) {
    const cur = await q(db().from('ceremony').select('status').eq('id', 1).single());
    if (cur.status !== 'running') throw bad('Inicie a cerimônia primeiro');
    await getCat(b.id);
    return setCeremony({ scene: 'category', category_id: b.id, reveal: null });
  },
  async 'ceremony.suspense'() {
    const cer = await q(db().from('ceremony').select('*').eq('id', 1).single());
    if (cer.status !== 'running' || !cer.category_id) throw bad('Apresente uma categoria primeiro');
    const cat = await getCat(cer.category_id);
    if (!['awaiting_reveal', 'revealed'].includes(cat.stage)) throw bad('Esta categoria ainda não foi apurada');
    return setCeremony({ scene: 'suspense', reveal: null });
  },
  async 'ceremony.reveal'() {
    const cer = await q(db().from('ceremony').select('*').eq('id', 1).single());
    if (cer.status !== 'running' || !cer.category_id) throw bad('Apresente uma categoria primeiro');
    if (!['suspense', 'reveal'].includes(cer.scene)) throw bad('Acione o suspense antes de revelar');
    const cat = await getCat(cer.category_id);
    if (!['awaiting_reveal', 'revealed'].includes(cat.stage)) throw bad('Esta categoria ainda não foi apurada');
    const rows = await q(db().from('results').select('*').eq('category_id', cat.id));
    const res = rows[0];
    if (!res) throw bad('Resultado não apurado');
    if (!res.winner_option_id) throw bad(res.is_tie ? 'EMPATE! Defina o vencedor no painel antes de revelar.' : 'Nenhum vencedor definido');
    const opt = await getOpt(res.winner_option_id);
    const votes = (res.tally || []).find((t) => t.option_id === opt.id)?.votes ?? 0;
    const reveal = {
      option_id: opt.id,
      label: opt.label,
      image_url: opt.image_url,
      author_name: opt.author_name,
      show_vote_count: cat.show_vote_count,
      votes: cat.show_vote_count ? votes : null,
      total_votes: cat.show_vote_count ? res.total_votes : null,
    };
    await q(db().from('categories').update({ stage: 'revealed' }).eq('id', cat.id));
    return setCeremony({ scene: 'reveal', reveal });
  },
  async 'ceremony.replay'() {
    return setCeremony({});
  },
  async 'ceremony.end'() {
    return setCeremony({ status: 'ended', scene: 'ended', reveal: null });
  },
  async 'ceremony.reset'() {
    return setCeremony({ status: 'idle', scene: 'opening', category_id: null, reveal: null });
  },
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  try {
    if (!SUPABASE_URL || !SERVICE_KEY || !ADMIN_PIN) {
      throw new HttpError(500, 'Servidor sem configuração: defina SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e ADMIN_PIN na Vercel.');
    }
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    if (body.action === 'login') return res.status(200).json({ ok: true, data: login(req, body) });
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!verify(token)) throw new HttpError(401, 'Sessão expirada. Entre novamente com o PIN.');
    const fn = actions[body.action];
    if (!fn) throw bad('Ação desconhecida');
    const data = await fn(body);
    return res.status(200).json({ ok: true, data });
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    return res.status(status).json({ error: e.message || 'Erro interno' });
  }
}
