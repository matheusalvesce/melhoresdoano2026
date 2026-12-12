import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { STAGE_LABEL, TYPE_LABEL, compressImage } from '../lib/util.js';
import { Spinner, Empty, StageBadge, Modal, useToasts } from '../components.jsx';

const TOKEN_KEY = 'fa_admin_token';

export async function adminApi(action, payload = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const r = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ action, ...payload }),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && action !== 'login') {
    sessionStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent(new Event('fa-logout'));
  }
  if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
  return j.data;
}

export default function Admin() {
  const [authed, setAuthed] = useState(!!sessionStorage.getItem(TOKEN_KEY));
  useEffect(() => {
    const f = () => setAuthed(false);
    window.addEventListener('fa-logout', f);
    return () => window.removeEventListener('fa-logout', f);
  }, []);
  return authed ? <Panel onLogout={() => { sessionStorage.removeItem(TOKEN_KEY); setAuthed(false); }} /> : <Login onDone={() => setAuthed(true)} />;
}

function Login({ onDone }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const { token } = await adminApi('login', { pin });
      sessionStorage.setItem(TOKEN_KEY, token);
      onDone();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="screen center">
      <form className="card narrow" onSubmit={submit}>
        <h1 className="display gold-text">Área do apresentador</h1>
        <label className="field">
          <span>PIN de acesso</span>
          <input type="password" inputMode="numeric" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="current-password" />
        </label>
        {err && <p className="error-text">{err}</p>}
        <button className="btn gold big" disabled={busy || !pin}>{busy ? 'Verificando…' : 'Entrar'}</button>
      </form>
    </div>
  );
}

function Panel({ onLogout }) {
  const [snap, setSnap] = useState(null);
  const [tab, setTab] = useState('categories');
  const [toasts, toast] = useToasts();
  const [loadErr, setLoadErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      setSnap(await adminApi('snapshot'));
      setLoadErr('');
    } catch (e) {
      setLoadErr(e.message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const iv = setInterval(refresh, 3000);
    return () => clearInterval(iv);
  }, [refresh]);

  const act = useCallback(
    async (action, payload, okMsg) => {
      try {
        const data = await adminApi(action, payload);
        if (okMsg) toast(okMsg);
        await refresh();
        return data;
      } catch (e) {
        toast(e.message, 'error');
        return null;
      }
    },
    [refresh, toast]
  );

  if (!snap) return <div className="screen center">{loadErr ? <p className="error-text">{loadErr}</p> : <Spinner />}</div>;

  const shareUrl = window.location.origin + '/';
  return (
    <div className="screen admin">
      <header className="topbar">
        <div className="brand display gold-text">Painel · Melhores do Ano Carlo Acutis <span>2026</span></div>
        <div className="top-actions">
          <span className="muted">{snap.participants.length} participante(s)</span>
          <button className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(shareUrl); toast('Link dos participantes copiado'); }}>Copiar link dos participantes</button>
          <button className="btn ghost sm" onClick={onLogout}>Sair</button>
        </div>
      </header>
      {loadErr && <p className="error-text pad">Conexão: {loadErr}</p>}
      <nav className="tabs">
        {[['categories', 'Categorias'], ['ceremony', 'Cerimônia'], ['people', 'Participantes']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>
      <main className="content wide">
        {tab === 'categories' && <Categories snap={snap} act={act} toast={toast} />}
        {tab === 'ceremony' && <CeremonyControl snap={snap} act={act} />}
        {tab === 'people' && <People snap={snap} act={act} />}
      </main>
      {toasts}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* CATEGORIAS                                                          */
/* ------------------------------------------------------------------ */
const NEXT = {
  waiting: ['nominating', 'Abrir indicações'],
  nominating: ['nominations_closed', 'Encerrar indicações'],
  nominations_closed: ['voting', 'Abrir votação'],
  voting: ['voting_closed', 'Encerrar votação'],
};
const BACK = {
  nominating: ['waiting', 'Voltar para “aguardando”'],
  nominations_closed: ['nominating', 'Reabrir indicações'],
  voting: ['nominations_closed', 'Cancelar votação (sem votos)'],
  voting_closed: ['voting', 'Reabrir votação'],
  awaiting_reveal: ['voting_closed', 'Desfazer apuração'],
};

function Categories({ snap, act, toast }) {
  const [editing, setEditing] = useState(null); // null | 'new' | category
  const cats = snap.categories;

  async function move(i, dir) {
    const ids = cats.map((c) => c.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await act('category.reorder', { ids });
  }

  return (
    <>
      <div className="row between">
        <h2 className="display">Categorias</h2>
        <button className="btn gold" onClick={() => setEditing('new')}>+ Nova categoria</button>
      </div>
      {cats.length === 0 && <Empty title="Nenhuma categoria criada">Crie a primeira categoria para começar (ex.: “Caloteiro do Ano”).</Empty>}
      {cats.map((c, i) => (
        <CategoryCard
          key={c.id}
          cat={c}
          index={i}
          total={cats.length}
          options={snap.options.filter((o) => o.category_id === c.id)}
          voters={snap.voters[c.id] || 0}
          result={snap.results.find((r) => r.category_id === c.id)}
          participants={snap.participants.length}
          act={act}
          onEdit={() => setEditing(c)}
          onMove={(d) => move(i, d)}
        />
      ))}
      {editing && (
        <CategoryForm
          cat={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (payload) => {
            const r = await act('category.save', payload, 'Categoria salva');
            if (r) setEditing(null);
          }}
          toast={toast}
        />
      )}
    </>
  );
}

function CategoryCard({ cat, index, total, options, voters, result, participants, act, onEdit, onMove }) {
  const [open, setOpen] = useState(false);
  const [newOpt, setNewOpt] = useState('');
  const editable = ['waiting', 'nominating', 'nominations_closed'].includes(cat.stage);
  const showVotes = ['voting', 'voting_closed', 'awaiting_reveal', 'revealed'].includes(cat.stage);
  const live = options.filter((o) => o.status === 'approved' || o.status === 'pending');
  const pending = live.filter((o) => o.status === 'pending').length;
  const next = NEXT[cat.stage];
  const back = BACK[cat.stage];
  const approved = options.filter((o) => o.status === 'approved');
  const sortedApproved = [...approved].sort((a, b) => b.votes - a.votes);
  const maxVotes = Math.max(1, ...approved.map((o) => o.votes));

  return (
    <article className="card cat-admin">
      <div className="row between wrap">
        <div>
          <h3 className="display">{cat.name}</h3>
          <div className="row gap wrap">
            <StageBadge stage={cat.stage} />
            <span className="muted">{TYPE_LABEL[cat.type]}</span>
            <span className="muted">{live.length} {cat.type === 'gallery' ? 'foto(s)' : 'opção(ões)'}{pending ? ` · ${pending} em análise` : ''}</span>
            {showVotes && <span className="muted">{voters}/{participants} votaram</span>}
          </div>
        </div>
        <div className="row gap wrap">
          <button className="icon-btn" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Subir">↑</button>
          <button className="icon-btn" onClick={() => onMove(1)} disabled={index === total - 1} aria-label="Descer">↓</button>
          <button className="btn ghost sm" onClick={onEdit}>Editar</button>
          <button className="btn ghost sm danger" onClick={() => confirm(`Excluir “${cat.name}” e tudo dentro dela?`) && act('category.delete', { id: cat.id }, 'Categoria excluída')}>Excluir</button>
        </div>
      </div>

      <div className="row gap wrap stage-actions">
        {next && <button className="btn gold" onClick={() => act('category.setStage', { id: cat.id, to: next[0] }, next[1])}>{next[1]}</button>}
        {cat.stage === 'voting_closed' && <button className="btn gold" onClick={() => act('category.tally', { id: cat.id }, 'Resultado apurado')}>Apurar resultado</button>}
        {cat.stage === 'awaiting_reveal' && <span className="muted">Resultado apurado. Revele na aba “Cerimônia”.</span>}
        {cat.stage === 'revealed' && <span className="muted">Vencedor já revelado na cerimônia.</span>}
        {back && <button className="btn ghost sm" onClick={() => act('category.setStage', { id: cat.id, to: back[0] }, back[1])}>{back[1]}</button>}
        <button className="btn ghost sm" onClick={() => setOpen(!open)}>{open ? 'Ocultar detalhes' : 'Ver alternativas e resultados'}</button>
      </div>

      {result && (
        <div className={`result-box ${result.is_tie && !result.winner_option_id ? 'tie' : ''}`}>
          {result.is_tie && !result.winner_option_id ? (
            <>
              <strong>⚠ EMPATE — decida quem vence (nada é escolhido automaticamente)</strong>
              <div className="row gap wrap">
                {result.tied_option_ids.map((id) => {
                  const o = options.find((x) => x.id === id);
                  return (
                    <button key={id} className="btn gold" onClick={() => act('category.setWinner', { id: cat.id, option_id: id }, 'Vencedor definido')}>
                      {o?.label || 'Foto'} ({o?.votes ?? 0} votos)
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <strong>
              Vencedor{result.decided_manually ? ' (definido manualmente)' : ''}:{' '}
              {options.find((o) => o.id === result.winner_option_id)?.label || 'foto vencedora'} · {result.total_votes} voto(s) no total
            </strong>
          )}
          {cat.stage === 'awaiting_reveal' && !(result.is_tie && !result.winner_option_id) && (
            <div className="row gap wrap">
              <span className="muted">Alterar vencedor:</span>
              <select defaultValue="" onChange={(e) => e.target.value && act('category.setWinner', { id: cat.id, option_id: e.target.value }, 'Vencedor definido')}>
                <option value="">Escolher…</option>
                {approved.map((o) => <option key={o.id} value={o.id}>{o.label || `Foto de ${o.author_name}`}</option>)}
              </select>
            </div>
          )}
        </div>
      )}

      {open && (
        <div className="details">
          {showVotes && sortedApproved.length > 0 && (
            <div className="bars">
              <h4>Votos (só você vê)</h4>
              {sortedApproved.map((o) => (
                <div key={o.id} className="bar-row">
                  <span className="bar-label">{o.label || `Foto de ${o.author_name}`}</span>
                  <div className="bar"><div style={{ width: `${(o.votes / maxVotes) * 100}%` }} /></div>
                  <span className="bar-n">{o.votes}</span>
                </div>
              ))}
            </div>
          )}
          <h4>Alternativas</h4>
          {cat.type !== 'gallery' && editable && (
            <form className="inline-form" onSubmit={async (e) => { e.preventDefault(); if (!newOpt.trim()) return; const r = await act('option.save', { category_id: cat.id, label: newOpt }, 'Alternativa adicionada'); if (r) setNewOpt(''); }}>
              <input value={newOpt} onChange={(e) => setNewOpt(e.target.value)} placeholder="Nova alternativa (ex.: Chico)" maxLength={80} />
              <button className="btn gold sm">Adicionar</button>
            </form>
          )}
          {live.length === 0 && <Empty title="Sem alternativas ainda" />}
          <div className="opt-table">
            {options.filter((o) => o.status !== 'rejected' && o.status !== 'merged').map((o) => (
              <div key={o.id} className={`opt-row ${o.status}`}>
                {o.image_url && <a href={o.image_url} target="_blank" rel="noreferrer"><img src={o.image_url} alt="" /></a>}
                <div className="opt-main">
                  <strong>{o.label || (o.image_url ? 'Foto sem legenda' : '—')}</strong>
                  <small className="muted">por {o.author_name || '—'}{o.status === 'pending' ? ' · EM ANÁLISE (parecida com outra)' : ''}</small>
                </div>
                {showVotes && <span className="votes-n">{o.votes}</span>}
                {editable && (
                  <div className="row gap wrap">
                    {o.status === 'pending' && <button className="btn gold sm" onClick={() => act('option.setStatus', { id: o.id, status: 'approved' }, 'Aprovada')}>Aprovar</button>}
                    {cat.type !== 'gallery' && (
                      <button className="btn ghost sm" onClick={() => { const v = prompt('Novo texto:', o.label); if (v && v.trim()) act('option.save', { id: o.id, label: v }, 'Atualizada'); }}>Editar</button>
                    )}
                    {cat.type !== 'gallery' && approved.filter((x) => x.id !== o.id).length > 0 && (
                      <select defaultValue="" onChange={(e) => { if (e.target.value && confirm('Unir esta indicação com a selecionada?')) act('option.merge', { id: o.id, into: e.target.value }, 'Indicações unidas'); e.target.value = ''; }}>
                        <option value="">Unir com…</option>
                        {approved.filter((x) => x.id !== o.id).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                      </select>
                    )}
                    <button className="btn ghost sm" onClick={() => act('option.setStatus', { id: o.id, status: 'rejected' }, 'Rejeitada')}>Rejeitar</button>
                    <button className="btn ghost sm danger" onClick={() => confirm('Excluir definitivamente?') && act('option.delete', { id: o.id }, 'Excluída')}>Excluir</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {options.some((o) => o.status === 'rejected' || o.status === 'merged') && (
            <details className="muted">
              <summary>Rejeitadas e unificadas ({options.filter((o) => ['rejected', 'merged'].includes(o.status)).length})</summary>
              {options.filter((o) => ['rejected', 'merged'].includes(o.status)).map((o) => (
                <div key={o.id} className="opt-row">
                  <div className="opt-main"><strong>{o.label || 'Foto'}</strong><small>{o.status === 'merged' ? 'unificada' : 'rejeitada'} · {o.author_name}</small></div>
                  {editable && <button className="btn ghost sm" onClick={() => act('option.setStatus', { id: o.id, status: 'approved' }, 'Restaurada')}>Restaurar</button>}
                </div>
              ))}
            </details>
          )}
        </div>
      )}
    </article>
  );
}

function CategoryForm({ cat, onClose, onSave, toast }) {
  const [f, setF] = useState({
    name: cat?.name || '',
    description: cat?.description || '',
    type: cat?.type || 'list',
    allow_participant_options: cat?.allow_participant_options ?? false,
    allow_photos: cat?.allow_photos ?? true,
    show_vote_count: cat?.show_vote_count ?? true,
    cover_url: cat?.cover_url || '',
    cover_path: cat?.cover_path || '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const typeLocked = cat && cat.stage !== 'waiting';

  async function uploadCover(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const blob = await compressImage(file, 1600, 0.82);
      const { path, token, publicUrl } = await adminApi('upload.sign', { ext: 'jpg' });
      const { error } = await supabase.storage.from('photos').uploadToSignedUrl(path, token, blob, { contentType: 'image/jpeg' });
      if (error) throw error;
      setF((s) => ({ ...s, cover_url: publicUrl, cover_path: path }));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={cat ? 'Editar categoria' : 'Nova categoria'} onClose={onClose}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); setBusy(true); onSave({ ...(cat ? { id: cat.id } : {}), ...f }).finally(() => setBusy(false)); }}>
        <label className="field"><span>Nome</span><input value={f.name} maxLength={80} onChange={(e) => set('name', e.target.value)} placeholder="Caloteiro do Ano" autoFocus /></label>
        <label className="field"><span>Descrição (opcional)</span><input value={f.description} maxLength={300} onChange={(e) => set('description', e.target.value)} /></label>
        <label className="field">
          <span>Tipo de categoria</span>
          <select value={f.type} disabled={typeLocked} onChange={(e) => set('type', e.target.value)}>
            <option value="list">Lista de opções (você cadastra as alternativas)</option>
            <option value="free">Indicações livres (todos podem sugerir)</option>
            <option value="gallery">Galeria de fotos (enviadas pelo celular)</option>
          </select>
        </label>
        {f.type === 'list' && (
          <label className="check"><input type="checkbox" checked={f.allow_participant_options} onChange={(e) => set('allow_participant_options', e.target.checked)} /> Permitir que participantes indiquem novas opções</label>
        )}
        {f.type === 'gallery' && (
          <label className="check"><input type="checkbox" checked={f.allow_photos} onChange={(e) => set('allow_photos', e.target.checked)} /> Permitir envio de fotos</label>
        )}
        <label className="check"><input type="checkbox" checked={f.show_vote_count} onChange={(e) => set('show_vote_count', e.target.checked)} /> Mostrar quantidade de votos na revelação do vencedor</label>
        <div className="field">
          <span>Imagem de capa (opcional)</span>
          {f.cover_url && <img className="cover-preview" src={f.cover_url} alt="" />}
          <div className="row gap">
            <label className="btn ghost sm">Escolher imagem<input type="file" accept="image/*" hidden onChange={uploadCover} /></label>
            {f.cover_url && <button type="button" className="btn ghost sm" onClick={() => setF((s) => ({ ...s, cover_url: '', cover_path: '' }))}>Remover</button>}
          </div>
        </div>
        <div className="row gap end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn gold" disabled={busy || !f.name.trim()}>{busy ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* CERIMÔNIA                                                           */
/* ------------------------------------------------------------------ */
function CeremonyControl({ snap, act }) {
  const { ceremony: cer, categories: cats, results, options } = snap;
  const idx = cats.findIndex((c) => c.id === cer.category_id);
  const cat = idx >= 0 ? cats[idx] : null;
  const running = cer.status === 'running';
  const result = cat ? results.find((r) => r.category_id === cat.id) : null;
  const ready = cat && ['awaiting_reveal', 'revealed'].includes(cat.stage);
  const tieBlocked = result && result.is_tie && !result.winner_option_id;

  const go = (i) => cats[i] && act('ceremony.showCategory', { id: cats[i].id });
  const sceneName = { opening: 'Abertura', category: 'Categoria em destaque', suspense: 'Suspense', reveal: 'Vencedor revelado', ended: 'Encerrada' }[cer.scene];

  return (
    <>
      <div className="row between wrap">
        <h2 className="display">Controle da cerimônia</h2>
        <a className="btn gold" href="/ceremony?fs=1" target="_blank" rel="noreferrer">🖥 Abrir tela da cerimônia (projetor)</a>
      </div>
      <p className="muted">Abra a tela da cerimônia na janela do projetor e clique para entrar em tela cheia. Ela obedece aos botões abaixo em tempo real.</p>

      <div className="card">
        <div className="row gap wrap">
          <span className="badge">{cer.status === 'idle' ? 'Cerimônia não iniciada' : cer.status === 'ended' ? 'Cerimônia encerrada' : `No ar · ${sceneName}`}</span>
          {cat && running && <strong className="display">{cat.name}</strong>}
        </div>

        <div className="ctl-grid">
          {!running && <button className="btn gold big" onClick={() => act('ceremony.start', {}, 'Cerimônia iniciada')}>▶ Iniciar cerimônia</button>}
          {running && (
            <>
              <button className="btn ghost" disabled={idx <= 0} onClick={() => go(idx - 1)}>◀ Categoria anterior</button>
              <button className="btn gold" disabled={!cats.length} onClick={() => go(idx < 0 ? 0 : idx)}>{idx < 0 ? 'Apresentar primeira categoria' : 'Reapresentar categoria'}</button>
              <button className="btn ghost" disabled={idx >= cats.length - 1} onClick={() => go(idx + 1)}>Próxima categoria ▶</button>
              <button className="btn gold" disabled={!cat || !ready || cer.scene === 'suspense'} onClick={() => act('ceremony.suspense')}>🥁 “E o vencedor é…”</button>
              <button className="btn gold big" disabled={!cat || !['suspense', 'reveal'].includes(cer.scene) || tieBlocked} onClick={() => act('ceremony.reveal')}>🏆 Revelar vencedor</button>
              <button className="btn ghost" onClick={() => act('ceremony.replay')}>↻ Reiniciar animação</button>
              <button className="btn ghost danger" onClick={() => confirm('Encerrar a cerimônia?') && act('ceremony.end', {}, 'Cerimônia encerrada')}>Encerrar cerimônia</button>
            </>
          )}
          {cer.status !== 'idle' && <button className="btn ghost" onClick={() => confirm('Voltar ao estado inicial da cerimônia (as categorias já reveladas continuam reveladas)?') && act('ceremony.reset')}>Reiniciar cerimônia</button>}
        </div>

        {running && cat && !ready && (
          <p className="notice warn">A categoria “{cat.name}” está em “{STAGE_LABEL[cat.stage]}”. Para revelar, encerre a votação e apure o resultado na aba Categorias.</p>
        )}
        {tieBlocked && (
          <div className="notice warn">
            <strong>EMPATE em “{cat.name}”.</strong> Escolha o vencedor:
            <div className="row gap wrap">
              {result.tied_option_ids.map((id) => {
                const o = options.find((x) => x.id === id);
                return <button key={id} className="btn gold sm" onClick={() => act('category.setWinner', { id: cat.id, option_id: id }, 'Vencedor definido')}>{o?.label || 'Foto'} ({o?.votes} votos)</button>;
              })}
            </div>
          </div>
        )}
      </div>

      <h3 className="display">Roteiro</h3>
      <div className="script">
        {cats.map((c, i) => (
          <div key={c.id} className={`script-row ${c.id === cer.category_id ? 'now' : ''}`}>
            <span className="script-n">{i + 1}</span>
            <strong>{c.name}</strong>
            <StageBadge stage={c.stage} />
            {running && <button className="btn ghost sm" onClick={() => go(i)}>Apresentar</button>}
          </div>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
function People({ snap, act }) {
  const list = snap.participants;
  return (
    <>
      <h2 className="display">Participantes ({list.length})</h2>
      {list.length === 0 && <Empty title="Ninguém entrou ainda">Compartilhe o link dos participantes no grupo.</Empty>}
      <div className="card">
        {list.map((p) => (
          <div key={p.id} className="opt-row">
            <div className="opt-main"><strong>{p.name}</strong><small className="muted">entrou às {new Date(p.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · {p.votes_cast} voto(s)</small></div>
            <button className="btn ghost sm danger" onClick={() => confirm(`Remover ${p.name}? Os votos dessa pessoa também serão apagados (re-apure se necessário).`) && act('participant.delete', { id: p.id }, 'Participante removido')}>Remover</button>
          </div>
        ))}
      </div>
    </>
  );
}
