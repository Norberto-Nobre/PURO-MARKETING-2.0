import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@pm2/database';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
