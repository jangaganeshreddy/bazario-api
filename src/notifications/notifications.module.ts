import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AlertsService } from './alerts.service.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [UsersModule],
  providers: [NotificationsService, AlertsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
