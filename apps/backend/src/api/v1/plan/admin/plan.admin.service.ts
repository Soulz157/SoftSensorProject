import { Injectable } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { recordActivity } from '@/lib/activity';
import { ACTIVITY } from '@/lib/activity-events';
import { AppException } from '@softsensor/common';
import type { AssignPlanDto, CreatePlanDto } from './dto/plan.admin.dto';

@Injectable()
export class PlanAdminService {
  constructor(private readonly prisma: PrismaService) {}

  async createPlanService(args: CreatePlanDto) {
    const existingPlan = await this.prisma.plan.findUnique({
      where: { name: args.name },
    });
    if (existingPlan) {
      throw new AppException({
        statusCode: 400,
        message: 'Plan with this name already exists',
        type: 'ERROR',
      });
    }

    const plan = await this.prisma.plan.create({
      data: {
        name: args.name,
        price: args.price,
        durationMonths: args.durationMonths,
      },
    });

    return {
      statusCode: 201,
      message: 'Plan created successfully',
      type: 'SUCCESS' as const,
      data: plan,
    };
  }

  async listPlansService() {
    const items = await this.prisma.plan.findMany({
      orderBy: { price: 'asc' },
    });
    return {
      statusCode: 200,
      message: 'Plans fetched successfully',
      type: 'SUCCESS' as const,
      data: items,
    };
  }

  async assignPlanService(userId: string, args: AssignPlanDto) {
    const plan = await this.prisma.plan.findUnique({
      where: { id: args.planId },
    });
    if (!plan) {
      throw new AppException({
        statusCode: 404,
        message: 'Plan not found',
        type: 'ERROR',
      });
    }

    const endDate = new Date();
    endDate.setMonth(endDate.getMonth() + plan.durationMonths);

    const [, subscription] = await this.prisma.$transaction([
      this.prisma.subscription.updateMany({
        where: { userId, status: 'ACTIVE' },
        data: { status: 'CANCELED' },
      }),
      this.prisma.subscription.create({
        data: {
          userId,
          planId: plan.id,
          status: 'ACTIVE',
          startDate: new Date(),
          endDate,
        },
        include: { plan: true },
      }),
    ]);

    // The user hears it in their bell; the admin who did it does not.
    await recordActivity(this.prisma, [
      {
        kind: ACTIVITY.PLAN_ASSIGNED,
        audience: 'ACCOUNT',
        userId,
        payload: { planName: plan.name },
        dedupeKey: `plan:${subscription.id}`,
      },
    ]);

    return {
      statusCode: 200,
      message: `Plan changed to ${plan.name}`,
      type: 'SUCCESS' as const,
      data: subscription,
    };
  }
}
