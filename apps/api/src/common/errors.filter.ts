import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@pm2/database';
import { DomainError } from '@pm2/domain';
import { AdapterUnavailableError, IntegrationError } from '@pm2/integrations';
import type { Response } from 'express';

/** Formato de erro consistente: { code, message, details? }. Nunca expõe stack, SQL ou segredos. */
@Catch()
export class ErrorsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof DomainError)
      return res.status(e.status).json({ code: e.code, message: e.message, details: e.details });
    if (e instanceof ThrottlerException)
      return res
        .status(429)
        .json({ code: 'RATE_LIMITED', message: 'Demasiados pedidos. Tente novamente dentro de instantes.' });
    if (e instanceof HttpException) {
      const r = e.getResponse() as any;
      const body =
        typeof r === 'string'
          ? { code: 'HTTP_' + e.getStatus(), message: r }
          : { code: r.code ?? 'HTTP_' + e.getStatus(), message: r.message ?? e.message, details: r.details };
      return res.status(e.getStatus()).json(body);
    }
    if (e instanceof AdapterUnavailableError)
      return res.status(503).json({ code: 'PROVIDER_UNAVAILABLE', message: e.message });
    if (e instanceof IntegrationError) {
      this.log.warn(`Integração ${e.provider}: ${e.kind} ${e.message}`);
      return res.status(502).json({ code: 'INTEGRATION_' + e.kind, message: e.message });
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      return res.status(409).json({ code: 'CONFLICT', message: 'Registo duplicado' });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')
      return res.status(404).json({ code: 'NOT_FOUND', message: 'Não encontrado' });
    this.log.error(e instanceof Error ? `${e.name}: ${e.message}` : 'erro desconhecido');
    return res.status(500).json({ code: 'INTERNAL', message: 'Erro interno. A equipa foi notificada.' });
  }
}
