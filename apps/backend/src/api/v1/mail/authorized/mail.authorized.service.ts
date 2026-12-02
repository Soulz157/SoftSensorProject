import { MailerService } from '@nestjs-modules/mailer';
import { Injectable } from '@nestjs/common';
import { env } from '@/config/env.config';

export interface SubscriptionExpiryEmail {
  planName: string;
  endDate: Date;
  daysLeft: number;
  expired: boolean;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

@Injectable()
export class MailAuthorizedService {
  constructor(private readonly mailerService: MailerService) {}

  async sendPasswordResetEmail(email: string, resetUrl: string): Promise<void> {
    await this.mailerService.sendMail({
      to: email,
      subject: 'Reset your password',
      html: `
        <p>You requested a password reset.</p>
        <p>Click the link below to reset your password. This link expires in 15 minutes.</p>
        <p><a href="${resetUrl}">${resetUrl}</a></p>
        <p>If you did not request this, please ignore this email.</p>
      `,
    });
  }

  async sendSubscriptionExpiryEmail(
    to: string,
    notice: SubscriptionExpiryEmail,
  ): Promise<void> {
    const plan = escapeHtml(notice.planName);
    const date = notice.endDate.toISOString().slice(0, 10);
    const renewUrl = `${env.CLIENT_APP_URL}/settings?tab=plans`;
    // The opt-out switch lives on the same tab as the plan itself.
    const settingsUrl = renewUrl;
    const days = `${notice.daysLeft} day${notice.daysLeft === 1 ? '' : 's'}`;

    await this.mailerService.sendMail({
      to,
      subject: notice.expired
        ? `Your ${notice.planName} plan has expired`
        : `Your ${notice.planName} plan ends in ${days}`,
      html: notice.expired
        ? `
        <p>Your <strong>${plan}</strong> plan expired on ${date}.</p>
        <p>Your account now uses the Free plan limits. Renew to restore your previous limits.</p>
        <p><a href="${renewUrl}">Renew your plan</a></p>
        <p style="color:#666;font-size:12px">You can turn these emails off in <a href="${settingsUrl}">Settings</a>.</p>
      `
        : `
        <p>Your <strong>${plan}</strong> plan ends on ${date}, in ${days}.</p>
        <p>After that date your account moves to the Free plan limits.</p>
        <p><a href="${renewUrl}">Manage your plan</a></p>
        <p style="color:#666;font-size:12px">You can turn these emails off in <a href="${settingsUrl}">Settings</a>.</p>
      `,
    });
  }
}
