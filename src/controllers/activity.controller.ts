import { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../config/prisma';

export async function getActivityLog(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  const { page = '1' } = req.query as { page?: string };
  const take = 30;
  const skip = (parseInt(page) - 1) * take;

  const [logs, total] = await Promise.all([
    prisma.activityLog.findMany({
      where: { clubId },
      include: { user: { select: { id: true, name: true, avatarUrl: true } } },
      orderBy: { createdAt: 'desc' },
      take,
      skip,
    }),
    prisma.activityLog.count({ where: { clubId } }),
  ]);

  return reply.send({ logs, total, page: parseInt(page), pages: Math.ceil(total / take) });
}
