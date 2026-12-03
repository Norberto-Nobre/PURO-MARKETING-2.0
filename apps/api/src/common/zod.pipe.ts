import { BadRequestException, PipeTransform } from '@nestjs/common';
import { z, ZodType } from 'zod';

export class ZodPipe<T> implements PipeTransform {
  constructor(private readonly schema: ZodType<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value);
    if (!r.success) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: 'Dados inválidos',
        details: z.flattenError(r.error).fieldErrors,
      });
    }
    return r.data;
  }
}
export const Z = <T>(s: ZodType<T>) => new ZodPipe(s);
