import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/plus-jakarta-sans';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Puro Marketing 2.0', template: '%s · Puro Marketing 2.0' },
  description:
    'Plataforma Puro Marketing 2.0: anúncios nas redes sociais em dois passos, pagos em kwanzas e avaliados pela equipa Puro Marketing.',
  applicationName: 'Puro Marketing 2.0',
  openGraph: {
    title: 'Puro Marketing 2.0',
    siteName: 'Puro Marketing 2.0',
    locale: 'pt_AO',
    type: 'website',
  },
  robots: { index: false, follow: false },
};
// Azul principal da paleta oficial (meta theme-color não aceita variáveis CSS). brand-check: allow
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#212F98' };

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
