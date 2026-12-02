import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'PM2.0 — Puro Marketing', template: '%s · PM2.0' },
  description:
    'Publicidade nas redes sociais em dois passos, paga em kwanzas, avaliada pela equipa Puro Marketing.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#312e81' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-AO">
      <body className="min-h-screen font-sans antialiased">
        <a href="#conteudo" className="skip-link">
          Saltar para o conteúdo
        </a>
        {children}
      </body>
    </html>
  );
}
