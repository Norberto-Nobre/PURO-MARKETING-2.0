// Impede testes de integração fora de uma BD MySQL terminada em _test e fora de produção.
const url = process.env.TEST_DATABASE_URL ?? 'mysql://pm2:pm2_local_dev@127.0.0.1:3306/pm2_test';
const db = url.split('/').pop().split('?')[0];
if (!/_test$/.test(db) || process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
  console.error(`Recusado: TEST_DATABASE_URL deve apontar para uma BD *_test (recebido: ${db})`);
  process.exit(1);
}
if (!url.startsWith('mysql://')) {
  console.error('Recusado: os testes de integração exigem MySQL');
  process.exit(1);
}
