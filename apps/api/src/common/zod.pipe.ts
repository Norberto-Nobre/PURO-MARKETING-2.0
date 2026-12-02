import { BadRequestException, PipeTransform } from '@nestjs/common';
import { ZodSchema } from 'zod';

export class ZodPipe<T> implements PipeTransform {
  constructor(private readonly schema: ZodSchema<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value);
    if (!r.success) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: 'Dados inválidos',
        details: r.error.flatten().fieldErrors,
      });
    }
    return r.data;
  }
}
export const Z = <T>(s: ZodSchema<T>) => new ZodPipe(s);
