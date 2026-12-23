import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Aba aberta desde antes de uma publicação pede um arquivo que não existe mais:
// recarrega uma vez e pega a versão nova.
window.addEventListener('vite:preloadError', (e) => {
  const chave = 'flow_recarregou';
  if (Date.now() - Number(sessionStorage.getItem(chave) ?? 0) < 60_000) return;
  e.preventDefault();
  sessionStorage.setItem(chave, String(Date.now()));
  window.location.reload();
});

class Protecao extends Component<{ children: ReactNode }, { falhou: boolean }> {
  state = { falhou: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  render() {
    if (!this.state.falhou) return this.props.children;
    return (
      <div role="alert" className="flex min-h-dvh flex-col items-center justify-center gap-5 p-6 text-center">
        <h1 className="text-xl font-bold">Esta tela travou</h1>
        <p className="max-w-md text-sm text-ink/75">Nada do que você já concluiu se perdeu. Recarregue para continuar.</p>
        <button type="button" onClick={() => window.location.reload()} className="btn-ouro min-h-11 rounded-xl px-5 text-sm font-semibold">Recarregar</button>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(<Protecao><App /></Protecao>);
