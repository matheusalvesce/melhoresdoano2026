export const STAGE_LABEL = {
  waiting: 'Aguardando indicações',
  nominating: 'Indicações abertas',
  nominations_closed: 'Indicações encerradas',
  voting: 'Votação aberta',
  voting_closed: 'Votação encerrada',
  awaiting_reveal: 'Aguardando revelação',
  revealed: 'Vencedor revelado',
};
export const TYPE_LABEL = { list: 'Lista de opções', free: 'Indicações livres', gallery: 'Galeria de fotos' };

export function norm(t = '') {
  return t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// Aviso amigável no celular (a regra definitiva fica no banco)
export function findSimilar(text, options) {
  const n = norm(text);
  if (!n) return { exact: null, similar: [] };
  let exact = null;
  const similar = [];
  for (const o of options) {
    if (!o.label) continue;
    const m = norm(o.label);
    if (m === n) { exact = o; continue; }
    const near = n.length >= 4 && lev(m, n) <= (n.length >= 8 ? 2 : 1);
    const contains = Math.min(m.length, n.length) >= 3 && ((` ${m} `).includes(` ${n} `) || (` ${n} `).includes(` ${m} `));
    if (near || contains) similar.push(o);
  }
  return { exact, similar };
}

function loadImg(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível ler a imagem')); };
    img.src = url;
  });
}

// Reduz fotos grandes do celular antes do upload (rápido e econômico)
export async function compressImage(file, max = 1600, quality = 0.82) {
  const img = await loadImg(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
  if (!blob) throw new Error('Falha ao processar a imagem');
  return blob;
}

export const cleanError = (msg = '') => msg.replace(/^DUPLICADA:\s*/, '').replace(/^error:\s*/i, '');
