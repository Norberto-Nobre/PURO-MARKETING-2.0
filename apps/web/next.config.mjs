/**
 * Proxy de /api: em desenvolvimento (e como fallback) o Next reencaminha /api para a API NestJS em 127.0.0.1.
 * Em produção, o NGINX do CloudPanel encaminha /api DIRECTAMENTE para a API (ver docs/DEPLOY-HOSTINGER-CLOUDPANEL.md),
 * preservando o corpo bruto dos webhooks e os cookies.
 */
const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@pm2/contracts'],
  // Compatibilidade com as rotas da versão anterior (redireccionamento seguro, só caminhos internos).
  async redirects() {
    return [
      { source: '/login', destination: '/entrar', permanent: false },
      { source: '/register', destination: '/registar', permanent: false },
    ];
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_INTERNAL_URL}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'" +
              (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '') +
              "; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://www.facebook.com",
          },
        ],
      },
    ];
  },
};
export default nextConfig;
