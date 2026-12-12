import { configured } from './lib/supabase.js';
import Participant from './participant/Participant.jsx';
import Admin from './admin/Admin.jsx';
import Ceremony from './ceremony/Ceremony.jsx';

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (!configured) {
    return (
      <div className="screen center">
        <div className="card narrow">
          <h1 className="display gold-text">Configuração pendente</h1>
          <p>Defina <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> nas variáveis de ambiente (arquivo <code>.env</code> local ou painel da Vercel) e gere o build novamente.</p>
        </div>
      </div>
    );
  }
  if (path.startsWith('/admin')) return <Admin />;
  if (path.startsWith('/ceremony')) return <Ceremony />;
  return <Participant />;
}
