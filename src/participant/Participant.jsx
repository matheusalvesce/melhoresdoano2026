import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { STAGE_LABEL, findSimilar, compressImage, cleanError } from '../lib/util.js';
import { Spinner, Empty, StageBadge, Lightbox, useToasts } from '../components.jsx';

export default function Participant() {
  const [boot, setBoot] = useState('loading'); // loading | join | ready | error
  const [me, setMe] = useState(null);
  const [bootError, setBootError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
          const { data, error } = await supabase.from('participants').select('*').eq('id', session.user.id).maybeSingle();
          if (error) throw error;
          if (data) { setMe(data); setBoot('ready'); return; }
        }
        setBoot('join');
      } catch (e) {
        setBootError(e.message);
        setBoot('error');
      }
    })();
  }, []);

  if (boot === 'loading') return <div className="screen center"><Spinner /></div>;
  if (boot === 'error')
    return (
      <div className="screen center">
        <div className="card narrow">
          <h2 className="display">Não foi possível conectar</h2>
          <p>{bootError}</p>
          <button className="btn gold" onClick={() => location.reload()}>Tentar novamente</button>
        </div>
      </div>
    );
  if (boot === 'join') return <Join onJoined={(p) => { setMe(p); setBoot('ready'); }} />;
  return <Dashboard me={me} />;
}

function Join({ onJoined }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e) {
    e.preventDefault();
    const n = name.trim().slice(0, 40);
    if (!n) return setErr('Digite seu nome para entrar.');
    setBusy(true);
    setErr('');
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        const { data, error } = await supabase.auth.signInAnonymously();
        if (error) throw error;
        session = data.session;
      }
      const { data, error } = await supabase.from('participants').upsert({ id: session.user.id, name: n }).select().single();
      if (error) throw error;
      onJoined(data);
    } catch (e2) {
      setErr(/anonymous/i.test(e2.message) ? 'O acesso anônimo não está habilitado no Supabase (veja o README).' : e2.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="screen center welcome">
      <div className="welcome-glow" aria-hidden="true" />
      <form className="welcome-card" onSubmit={submit}>
        <p className="eyebrow-plain">Você foi convidado para a noite de gala</p>
        <p className="welcome-pre display">Melhores do Ano</p>
        <h1 className="display gold-text welcome-title">Carlo<br />Acutis</h1>
        <p className="welcome-year display">2026</p>
        <label className="field">
          <span>Como seus amigos te chamam?</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Seu nome" autoComplete="given-name" enterKeyHint="go" />
        </label>
        {err && <p className="error-text">{err}</p>}
        <button className="btn gold big" disabled={busy}>{busy ? 'Entrando…' : 'Entrar na premiação'}</button>
      </form>
    </div>
  );
}

function useParticipantData() {
  const [state, setState] = useState({ loading: true, error: null, categories: [], options: [], votes: [] });
  const load = useCallback(async () => {
    const [c, o, v] = await Promise.all([
      supabase.from('categories').select('*').order('position'),
      supabase.from('options').select('*').in('status', ['approved', 'pending']).order('created_at'),
      supabase.from('votes').select('category_id,option_id'),
    ]);
    const error = c.error || o.error || v.error;
    setState((s) => ({
      loading: false,
      error: error ? error.message : null,
      categories: c.data ?? s.categories,
      options: o.data ?? s.options,
      votes: v.data ?? s.votes,
    }));
  }, []);

  useEffect(() => {
    load();
    let t;
    const kick = () => { clearTimeout(t); t = setTimeout(load, 250); };
    const channel = supabase
      .channel('participant-feed')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, kick)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'options' }, kick)
      .subscribe();
    const poll = setInterval(load, 12000); // rede de segurança caso o celular perca a conexão
    const vis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', load);
    return () => {
      clearTimeout(t);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('online', load);
      supabase.removeChannel(channel);
    };
  }, [load]);

  return { ...state, reload: load };
}

function Dashboard({ me }) {
  const data = useParticipantData();
  const [openId, setOpenId] = useState(null);
  const [toasts, toast] = useToasts();
  const cat = data.categories.find((c) => c.id === openId);

  return (
    <div className="screen app">
      <header className="topbar">
        <div className="brand display gold-text">Melhores do Ano Carlo Acutis <span>2026</span></div>
        <div className="who">Olá, <strong>{me.name}</strong></div>
      </header>
      <main className="content">
        {data.loading && <Spinner />}
        {data.error && <p className="error-text">Conexão instável: {data.error}. Tentando novamente…</p>}
        {!data.loading && cat && (
          <CategoryView
            key={cat.id}
            me={me}
            cat={cat}
            options={data.options.filter((o) => o.category_id === cat.id)}
            myVote={data.votes.find((v) => v.category_id === cat.id)}
            reload={data.reload}
            toast={toast}
            onBack={() => setOpenId(null)}
          />
        )}
        {!data.loading && !cat && (
          <>
            <h2 className="section-title display">Categorias</h2>
            {data.categories.length === 0 && <Empty title="Nenhuma categoria ainda">O apresentador está preparando a cerimônia. Fique por aqui — esta tela atualiza sozinha.</Empty>}
            <div className="cat-list">
              {data.categories.map((c) => {
                const voted = data.votes.some((v) => v.category_id === c.id);
                const count = data.options.filter((o) => o.category_id === c.id).length;
                return (
                  <button key={c.id} className="cat-card" onClick={() => setOpenId(c.id)} style={c.cover_url ? { '--cover': `url(${c.cover_url})` } : undefined}>
                    <div className="cat-card-main">
                      <strong className="display">{c.name}</strong>
                      {c.description && <small>{c.description}</small>}
                    </div>
                    <div className="cat-card-meta">
                      <StageBadge stage={c.stage} />
                      <span className="muted">{count} {c.type === 'gallery' ? (count === 1 ? 'foto' : 'fotos') : (count === 1 ? 'opção' : 'opções')}</span>
                      {c.stage === 'voting' && !voted && <span className="pill-todo">Falta votar</span>}
                      {voted && <span className="pill-done">Voto registrado ✓</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </main>
      {toasts}
    </div>
  );
}

function CategoryView({ me, cat, options, myVote, reload, toast, onBack }) {
  const [lightbox, setLightbox] = useState(null);
  const approved = options.filter((o) => o.status === 'approved');
  const isGallery = cat.type === 'gallery';

  return (
    <section>
      <button className="link-back" onClick={onBack}>← Todas as categorias</button>
      <div className="cat-head" style={cat.cover_url ? { '--cover': `url(${cat.cover_url})` } : undefined}>
        <h2 className="display gold-text">{cat.name}</h2>
        {cat.description && <p>{cat.description}</p>}
        <StageBadge stage={cat.stage} />
      </div>

      {cat.stage === 'waiting' && <Empty title="Ainda não abriu">As indicações desta categoria vão abrir em breve. Esta tela se atualiza sozinha.</Empty>}

      {cat.stage === 'nominating' && (
        <Nominate me={me} cat={cat} options={options} reload={reload} toast={toast} onZoom={setLightbox} />
      )}

      {['nominations_closed'].includes(cat.stage) && (
        <>
          <p className="notice">Indicações encerradas. A votação abre em breve.</p>
          <OptionList options={approved} isGallery={isGallery} onZoom={setLightbox} />
        </>
      )}

      {cat.stage === 'voting' && (
        <Vote cat={cat} options={approved} myVote={myVote} reload={reload} toast={toast} onZoom={setLightbox} isGallery={isGallery} />
      )}

      {['voting_closed', 'awaiting_reveal'].includes(cat.stage) && (
        <>
          <p className="notice">Votação encerrada. O resultado será revelado na cerimônia! 🥁</p>
          {myVote && <p className="muted center-text">Seu voto foi registrado.</p>}
          <OptionList options={approved} isGallery={isGallery} onZoom={setLightbox} highlight={myVote?.option_id} />
        </>
      )}

      {cat.stage === 'revealed' && (
        <>
          <p className="notice gold">O vencedor foi revelado na cerimônia. Olhe para o telão! 🏆</p>
          <OptionList options={approved} isGallery={isGallery} onZoom={setLightbox} highlight={myVote?.option_id} />
        </>
      )}

      <Lightbox item={lightbox} onClose={() => setLightbox(null)} />
    </section>
  );
}

function OptionList({ options, isGallery, onZoom, highlight }) {
  if (!options.length) return <Empty title="Sem alternativas" />;
  if (isGallery)
    return (
      <div className="gallery">
        {options.map((o) => (
          <button key={o.id} className={`photo ${highlight === o.id ? 'mine' : ''}`} onClick={() => onZoom(o)}>
            <img src={o.image_url} alt={o.label || 'Foto'} loading="lazy" />
            <span className="photo-cap">{o.label || 'Sem legenda'}<small>por {o.author_name}</small></span>
          </button>
        ))}
      </div>
    );
  return (
    <ul className="plain-list">
      {options.map((o) => (
        <li key={o.id} className={highlight === o.id ? 'mine' : ''}>
          <span>{o.label}</span>
          {highlight === o.id && <em>seu voto</em>}
        </li>
      ))}
    </ul>
  );
}

function Nominate({ me, cat, options, reload, toast, onZoom }) {
  const isGallery = cat.type === 'gallery';
  const canText = !isGallery && (cat.type === 'free' || cat.allow_participant_options);
  const canPhoto = isGallery && cat.allow_photos;
  const visible = options.filter((o) => o.status !== 'rejected');

  async function remove(o) {
    if (!confirm('Remover sua indicação?')) return;
    const { error } = await supabase.from('options').delete().eq('id', o.id);
    if (error) toast(error.message, 'error');
    else { toast('Indicação removida'); reload(); }
  }

  return (
    <>
      <p className="notice">
        {canText && 'Indique! Tudo que você enviar aparece para todo mundo. Ainda não é hora de votar.'}
        {canPhoto && 'Envie suas fotos direto da galeria. Ainda não é hora de votar.'}
        {!canText && !canPhoto && 'As alternativas estão definidas pelo apresentador. A votação abre em breve.'}
      </p>
      {canText && <TextForm cat={cat} options={visible} reload={reload} toast={toast} />}
      {canPhoto && <PhotoForm me={me} cat={cat} reload={reload} toast={toast} />}
      {visible.length === 0 ? (
        <Empty title="Nada por aqui ainda">Seja o primeiro a indicar!</Empty>
      ) : isGallery ? (
        <div className="gallery">
          {visible.map((o) => (
            <div key={o.id} className="photo-wrap">
              <button className="photo" onClick={() => onZoom(o)}>
                <img src={o.image_url} alt={o.label || 'Foto'} loading="lazy" />
                <span className="photo-cap">{o.label || 'Sem legenda'}<small>por {o.author_name}</small></span>
              </button>
              {o.author_id === me.id && <button className="mini-del" onClick={() => remove(o)}>Remover</button>}
            </div>
          ))}
        </div>
      ) : (
        <ul className="plain-list">
          {visible.map((o) => (
            <li key={o.id}>
              <span>
                {o.label}
                {o.status === 'pending' && <em className="tag-review">em análise</em>}
              </span>
              <small className="muted">{o.author_name === 'Organização' ? 'da organização' : `por ${o.author_name}`}</small>
              {o.author_id === me.id && <button className="mini-del" onClick={() => remove(o)}>✕</button>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function TextForm({ cat, options, reload, toast }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const { exact, similar } = useMemo(() => findSimilar(text, options), [text, options]);

  async function submit(e) {
    e.preventDefault();
    const t = text.trim();
    if (!t || exact) return;
    setBusy(true);
    const { error } = await supabase.from('options').insert({ category_id: cat.id, label: t });
    setBusy(false);
    if (error) return toast(cleanError(error.message), 'error');
    setText('');
    toast('Indicação enviada!');
    reload();
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={80} placeholder="Escreva sua indicação" enterKeyHint="send" />
      <button className="btn gold" disabled={busy || !text.trim() || !!exact}>{busy ? '…' : 'Indicar'}</button>
      {exact && <p className="hint warn">“{exact.label}” já foi indicado. Escolha outra ou veja a lista abaixo.</p>}
      {!exact && similar.length > 0 && (
        <p className="hint">
          Parecido com: {similar.slice(0, 3).map((s) => `“${s.label}”`).join(', ')}. Se for a mesma coisa, não precisa repetir. Se enviar mesmo assim, o apresentador vai analisar.
        </p>
      )}
    </form>
  );
}

function PhotoForm({ me, cat, reload, toast }) {
  const [busy, setBusy] = useState(false);
  const [caption, setCaption] = useState('');

  async function onFiles(e) {
    const files = [...(e.target.files || [])].slice(0, 5);
    e.target.value = '';
    if (!files.length) return;
    setBusy(true);
    let ok = 0;
    for (const file of files) {
      try {
        const blob = await compressImage(file);
        const path = `${me.id}/${crypto.randomUUID()}.jpg`;
        const up = await supabase.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
        if (up.error) throw up.error;
        const { data: pub } = supabase.storage.from('photos').getPublicUrl(path);
        const { error } = await supabase.from('options').insert({
          category_id: cat.id,
          label: caption.trim() || null,
          image_path: path,
          image_url: pub.publicUrl,
        });
        if (error) {
          await supabase.storage.from('photos').remove([path]);
          throw error;
        }
        ok++;
      } catch (err) {
        toast(cleanError(err.message), 'error');
      }
    }
    setBusy(false);
    if (ok) { toast(ok > 1 ? `${ok} fotos enviadas!` : 'Foto enviada!'); setCaption(''); reload(); }
  }

  return (
    <div className="photo-form">
      <input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={80} placeholder="Legenda (opcional)" />
      <label className={`btn gold big ${busy ? 'disabled' : ''}`}>
        {busy ? 'Enviando…' : '📷 Escolher foto da galeria'}
        <input type="file" accept="image/*" multiple hidden disabled={busy} onChange={onFiles} />
      </label>
      <small className="muted">Até 5 fotos por pessoa. Elas são reduzidas automaticamente.</small>
    </div>
  );
}

function Vote({ cat, options, myVote, reload, toast, onZoom, isGallery }) {
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function confirm() {
    setBusy(true);
    const { error } = await supabase.from('votes').insert({ category_id: cat.id, option_id: sel });
    setBusy(false);
    setConfirming(false);
    if (error) {
      if (error.code === '23505') toast('Você já votou nesta categoria.', 'error');
      else toast(cleanError(error.message), 'error');
    } else {
      toast('Voto registrado! 🎉');
    }
    reload();
  }

  if (myVote) {
    return (
      <>
        <div className="voted-banner">
          <span className="check">✓</span>
          <strong>Voto registrado</strong>
          <small>Não é possível alterar. O resultado só aparece na cerimônia.</small>
        </div>
        <OptionList options={options} isGallery={isGallery} onZoom={onZoom} highlight={myVote.option_id} />
      </>
    );
  }

  const chosen = options.find((o) => o.id === sel);
  return (
    <>
      <p className="notice gold">Escolha UMA opção. Depois de confirmar, não dá para mudar.</p>
      {options.length === 0 && <Empty title="Sem alternativas" />}
      {isGallery ? (
        <div className="gallery">
          {options.map((o) => (
            <div key={o.id} className={`photo-wrap ${sel === o.id ? 'selected' : ''}`}>
              <button className="photo" onClick={() => setSel(o.id)} aria-pressed={sel === o.id}>
                <img src={o.image_url} alt={o.label || 'Foto'} loading="lazy" />
                <span className="photo-cap">{o.label || 'Sem legenda'}<small>por {o.author_name}</small></span>
              </button>
              <button className="mini-zoom" onClick={() => onZoom(o)} aria-label="Ampliar">⤢</button>
            </div>
          ))}
        </div>
      ) : (
        <div className="vote-list" role="radiogroup">
          {options.map((o) => (
            <button key={o.id} role="radio" aria-checked={sel === o.id} className={`vote-opt ${sel === o.id ? 'selected' : ''}`} onClick={() => setSel(o.id)}>
              <span className="radio" />
              <span>{o.label}</span>
            </button>
          ))}
        </div>
      )}
      <div className="sticky-cta">
        <button className="btn gold big" disabled={!sel} onClick={() => setConfirming(true)}>
          {sel ? 'Votar nesta opção' : 'Selecione uma opção'}
        </button>
      </div>
      {confirming && chosen && (
        <div className="modal-back" onClick={() => !busy && setConfirming(false)}>
          <div className="modal small" onClick={(e) => e.stopPropagation()}>
            <h3 className="display">Confirmar voto?</h3>
            {isGallery ? <img className="confirm-img" src={chosen.image_url} alt="" /> : <p className="confirm-name gold-text display">{chosen.label}</p>}
            <p className="muted">Depois de confirmar, não será possível alterar.</p>
            <div className="row">
              <button className="btn ghost" disabled={busy} onClick={() => setConfirming(false)}>Voltar</button>
              <button className="btn gold" disabled={busy} onClick={confirm}>{busy ? 'Enviando…' : 'Confirmar voto'}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
