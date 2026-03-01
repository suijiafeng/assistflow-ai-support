import { Module } from '@nestjs/common';
import { SseService } from './sse/sse.service.js';
import { StoreService } from './store/store.service.js';

@Module({
  providers: [StoreService, SseService],
})
export class AppModule {}
