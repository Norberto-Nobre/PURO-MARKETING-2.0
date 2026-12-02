/** Erro de domínio com código estável, convertido em HTTP pela API. */
export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 423 | 503 = 422,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
export const notFound = (what: string) => new DomainError('NOT_FOUND', `${what} não encontrado`, 404);
export const conflict = (code: string, msg: string) => new DomainError(code, msg, 409);
