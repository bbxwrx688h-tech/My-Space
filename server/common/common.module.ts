import { Global, Module } from '@nestjs/common';
import { SessionGuard } from '../features/auth/domain/session';
import { NotificationService } from './notifications/notification.service';

/** Cross-cutting providers shared by every feature module. */
@Global()
@Module({
  providers: [SessionGuard, NotificationService],
  exports: [SessionGuard, NotificationService],
})
export class CommonModule {}
