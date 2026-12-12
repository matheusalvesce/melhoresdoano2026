import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.js';

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* Partículas douradas flutuando */
function Particles() {
  const ref = useRef(null);
  useEffect(() => {
    if (reduced()) return;
    const c = ref.current;
    const ctx = c.getContext('2d');
    let w, h, raf;
    const resize = () => { w = c.width = window.innerWidth; h = c.height = window.innerHeight; };
    resize();
    window.addEventListener('resize', resize);
    const motes = Array.from({ length: 70 }, () => ({
      x: Math.random() * w, y: Math.random() * h, r: Math.random() * 2.2 + 0.4,
      v: Math.random() * 0.35 + 0.08, a: Math.random() * Math.PI * 2, s: Math.random() * 0.02 + 0.005,
    }));
    const tick = () => {
      ctx.clearRect(0, 0, w, h);
      for (const m of motes) {
        m.y -= m.v; m.a += m.s;
        if (m.y < -10) { m.y = h + 10; m.x = Math.random() * w; }
        const alpha = 0.25 + 0.5 * Math.abs(Math.sin(m.a));
        ctx.beginPath();
        ctx.arc(m.x + Math.sin(m.a) * 12, m.y, m.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(247, 218, 120, ${alpha})`;
        ctx.shadowBlur = 10; ctx.shadowColor = '#f5c542';
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, []);
  return <canvas ref={ref} className="fx-canvas" aria-hidden="true" />;
}

/* Confete dourado */
function Confetti() {
  const ref = useRef(null);
  useEffect(() => {
    if (reduced()) return;
    const c = ref.current;
    const ctx = c.getContext('2d');
    const w = (c.width = window.innerWidth), h = (c.height = window.innerHeight);
    const colors = ['#f7e7a1', '#f5c542', '#d4a537', '#b8860b', '#fff6d6', '#ffffff'];
    const make = (n, fromTop) => Array.from({ length: n }, () => ({
      x: fromTop ? Math.random() * w : w / 2 + (Math.random() - 0.5) * 200,
      y: fromTop ? -20 - Math.random() * h * 0.4 : h * 0.55,
      vx: fromTop ? (Math.random() - 0.5) * 3 : (Math.random() - 0.5) * 22,
      vy: fromTop ? Math.random() * 3 + 2 : -(Math.random() * 18 + 8),
      s: Math.random() * 10 + 6, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3,
      col: colors[(Math.random() * colors.length) | 0],
    }));
    let pieces = make(180, false);
    const t1 = setTimeout(() => { pieces = pieces.concat(make(140, true)); }, 900);
    const t2 = setTimeout(() => { pieces = pieces.concat(make(120, true)); }, 2400);
    let raf; const start = performance.now();
    const tick = (now) => {
      ctx.clearRect(0, 0, w, h);
      for (const p of pieces) {
        p.vy += 0.28; p.vx *= 0.992; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.col; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
      }
      pieces = pieces.filter((p) => p.y < h + 40);
      if (now - start < 12000 && pieces.length) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); clearTimeout(t1); clearTimeout(t2); };
  }, []);
  return <canvas ref={ref} className="fx-canvas top" aria-hidden="true" />;
}

function Beams() {
  return (
    <div className="beams" aria-hidden="true">
      <i className="beam b1" /><i className="beam b2" /><i className="beam b3" />
    </div>
  );
}

/* ---------------- Cenas ---------------- */
function Idle({ ended }) {
  return (
    <div className="scene center-col">
      <p className="c-kicker">Melhores do Ano</p>
      <h1 className="c-title gold-shimmer">CARLO ACUTIS</h1>
      <p className="c-year">2026</p>
      <p className="c-sub">{ended ? 'Obrigado por esta noite. Até a próxima edição.' : 'A cerimônia vai começar em instantes'}</p>
    </div>
  );
}

function Opening() {
  return (
    <div className="scene center-col opening">
      <div className="curtain left" /><div className="curtain right" />
      <p className="c-kicker delay1">Melhores do Ano</p>
      <h1 className="c-title gold-shimmer rise">CARLO ACUTIS</h1>
      <p className="c-year delay2">2026</p>
      <div className="rule delay2" />
    </div>
  );
}

function CategoryScene({ cat }) {
  return (
    <div className="scene center-col category-scene" style={cat?.cover_url ? { '--cover': `url(${cat.cover_url})` } : undefined}>
      {cat?.cover_url && <div className="cover-bg" />}
      <p className="c-kicker">Categoria</p>
      <h1 className="c-cat gold-shimmer">{cat?.name || '—'}</h1>
      {cat?.description && <p className="c-sub">{cat.description}</p>}
    </div>
  );
}

function Suspense() {
  const [n, setN] = useState(3);
  useEffect(() => {
    const t = setInterval(() => setN((x) => (x > 0 ? x - 1 : 0)), 1200);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="scene center-col">
      <p className="c-suspense gold-shimmer">E O VENCEDOR É...</p>
      <div className={`count ${n === 0 ? 'done' : ''}`} key={n}>{n > 0 ? n : <span className="dots">· · ·</span>}</div>
    </div>
  );
}

function Reveal({ reveal, cat }) {
  if (!reveal) return <Idle />;
  return (
    <div className="scene center-col reveal-scene">
      <div className="sunburst" aria-hidden="true" />
      <Confetti />
      <p className="c-kicker pop1">{cat?.name}</p>
      <p className="c-winner-lbl pop1">O vencedor é</p>
      {reveal.image_url ? (
        <figure className="winner-photo pop2">
          <img src={reveal.image_url} alt={reveal.label || 'Foto vencedora'} />
          <figcaption>
            {reveal.label && <strong>{reveal.label}</strong>}
            {reveal.author_name && <span>Foto de {reveal.author_name}</span>}
          </figcaption>
        </figure>
      ) : (
        <h1 className="c-winner gold-shimmer pop2">{reveal.label}</h1>
      )}
      {reveal.show_vote_count && reveal.votes != null && (
        <p className="c-votes pop3">{reveal.votes} {reveal.votes === 1 ? 'voto' : 'votos'}{reveal.total_votes ? ` de ${reveal.total_votes}` : ''}</p>
      )}
    </div>
  );
}

/* ---------------- Tela principal ---------------- */
export default function Ceremony() {
  const [cer, setCer] = useState(null);
  const [cats, setCats] = useState([]);
  const [isFs, setIsFs] = useState(!!document.fullscreenElement);
  const [hideUi, setHideUi] = useState(false);
  const wantFs = new URLSearchParams(window.location.search).get('fs') === '1';

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('ceremony').select('*').eq('id', 1).single(),
      supabase.from('categories').select('id,name,description,cover_url,position').order('position'),
    ]);
    if (a.data) setCer(a.data);
    if (b.data) setCats(b.data);
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('ceremony-feed')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ceremony' }, (p) => p.new && setCer(p.new))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, load)
      .subscribe();
    const poll = setInterval(load, 2500); // garante sincronia mesmo se o websocket cair
    return () => { clearInterval(poll); supabase.removeChannel(ch); };
  }, [load]);

  useEffect(() => {
    const onFs = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    const onKey = (e) => { if (e.key.toLowerCase() === 'f') toggleFs(); };
    window.addEventListener('keydown', onKey);
    let t;
    const onMove = () => { setHideUi(false); clearTimeout(t); t = setTimeout(() => setHideUi(true), 3000); };
    window.addEventListener('mousemove', onMove);
    onMove();
    return () => { document.removeEventListener('fullscreenchange', onFs); window.removeEventListener('keydown', onKey); window.removeEventListener('mousemove', onMove); clearTimeout(t); };
  }, []);

  function toggleFs() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  const cat = cats.find((c) => c.id === cer?.category_id);
  let scene = null;
  if (!cer) scene = <Idle />;
  else if (cer.status === 'idle') scene = <Idle />;
  else if (cer.status === 'ended' || cer.scene === 'ended') scene = <Idle ended />;
  else if (cer.scene === 'opening') scene = <Opening />;
  else if (cer.scene === 'category') scene = <CategoryScene cat={cat} />;
  else if (cer.scene === 'suspense') scene = <Suspense />;
  else if (cer.scene === 'reveal') scene = <Reveal reveal={cer.reveal} cat={cat} />;

  return (
    <div className={`ceremony ${hideUi ? 'hide-cursor' : ''}`}>
      <div className="vignette" aria-hidden="true" />
      <Beams />
      <Particles />
      <div className="scene-host" key={cer ? `${cer.nonce}-${cer.scene}-${cer.status}` : 'x'}>{scene}</div>

      {wantFs && !isFs && (
        <button className="fs-gate" onClick={toggleFs}>Clique para entrar em tela cheia</button>
      )}
      <button className={`fs-btn ${hideUi ? 'hidden' : ''}`} onClick={toggleFs} aria-label="Tela cheia">{isFs ? 'Sair da tela cheia (F)' : 'Tela cheia (F)'}</button>
    </div>
  );
}
