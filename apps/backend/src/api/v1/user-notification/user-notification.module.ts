import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { SubscriptionExpiryService } from './core/subscription-expiry.service';
import { UserNotificationEmailService } from './core/user-notification-email.service';
import { UserNotificationAuthorizedController } from './authorized/user-notification.authorized.controller';
import { UserNotificationAuthorizedService } from './authorized/user-notification.authorized.service';

/**
 * Account-level notices for one user (today: subscription expiry), as opposed
 * to `NotificationModule`, whose events belong to a workspace and a model.
 * `MailModule` supplies the optional email.
 */
@Module({
  imports: [MailModule],
  controllers: [UserNotificationAuthorizedController],
  providers: [
    UserNotificationAuthorizedService,
    SubscriptionExpiryService,
    UserNotificationEmailService,
  ],
})
export class UserNotificationModule {}
