/**
 * Bootstrap seguro do primeiro Super Administrador.
 * Uso: ADMIN_EMAIL=... ADMIN_NAME="..." ADMIN_PASSWORD_FILE=/caminho/protegido node dist/bootstrap-admin.js
 * A palavra-passe NUNCA é passada na linha de comando nem fica no código. O ficheiro deve ser apagado após uso.
 * O administrador terá de activar MFA no primeiro acesso ao painel administrativo.
 */
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { readFileSync } from 'fs';

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const name = process.env.ADMIN_NAME?.trim() || 'Super Administrador';
  const file = process.env.ADMIN_PASSWORD_FILE;
  if (!email || !file) throw new Error('Defina ADMIN_EMAIL e ADMIN_PASSWORD_FILE');
  const password = readFileSync(file, 'utf8').trim();
  if (password.length < 14 || /^(admin|password|123)/i.test(password)) {
    throw new Error('Palavra-passe de administrador fraca (mínimo 14 caracteres, não trivial)');
  }
  const prisma = new PrismaClient();
  try {
    const role = await prisma.role.findUnique({ where: { key: 'SUPER_ADMIN' } });
    if (!role) throw new Error('Execute o seed primeiro (papéis inexistentes)');
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const user = await prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, name, passwordHash, emailVerifiedAt: new Date() },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: role.id } },
      update: {},
      create: { userId: user.id, roleId: role.id },
    });
    await prisma.auditLog.create({
      data: { actorType: 'SYSTEM', action: 'admin.bootstrap', targetType: 'user', targetId: user.id },
    });
    console.log(`Super Administrador pronto: ${email}. Active o MFA no primeiro acesso.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
