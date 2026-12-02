import { Prisma, PrismaClient } from '@prisma/client';

export * from '@prisma/client';

let shared: PrismaClient | undefined;

export function getPrisma(): PrismaClient {
  if (!shared) shared = new PrismaClient();
  return shared;
}

/** Converte BigInt de montantes para number (seguro até 9e15 cêntimos). */
export function n(v: bigint | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  const num = typeof v === 'bigint' ? Number(v) : v;
  if (!Number.isSafeInteger(num)) throw new Error('Montante fora do intervalo seguro');
  return num;
}

export type Tx = Prisma.TransactionClient;

/** Erro de chave única do Prisma (P2002). */
export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

/** Protecção: nunca executar operações destrutivas de teste contra uma BD que não seja de teste. */
export function assertTestDatabase(url = process.env.DATABASE_URL ?? ''): void {
  const db = url.split('/').pop()?.split('?')[0] ?? '';
  if (
    !/_test$|_test_\w+$/.test(db) ||
    process.env.APP_ENV === 'production' ||
    process.env.NODE_ENV === 'production'
  ) {
    throw new Error(`Recusado: operação de teste numa BD que não termina em _test (${db || 'desconhecida'})`);
  }
}
