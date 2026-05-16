import { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../config/prisma';
import { z } from 'zod';
import { hashPassword } from '../utils/password';
import { logActivity } from '../utils/activity';
import { createNotification } from '../utils/notifications';
import { ClubRole } from '@prisma/client';

const requestSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  message: z.string().optional(),
});

// Public: list clubs for the signup page
export async function getPublicClubs(req: FastifyRequest, reply: FastifyReply) {
  const clubs = await prisma.club.findMany({
    where: { isPublic: true },
    select: { id: true, name: true, description: true, _count: { select: { members: true } } },
    orderBy: { name: 'asc' },
  });
  return reply.send(clubs);
}

// Public: submit a join request
export async function submitJoinRequest(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  const body = requestSchema.parse(req.body);

  const club = await prisma.club.findUnique({ where: { id: clubId } });
  if (!club) return reply.status(404).send({ error: 'Club not found' });

  // Check if already a member
  const existingUser = await prisma.user.findUnique({ where: { email: body.email } });
  if (existingUser) {
    const isMember = await prisma.clubMember.findUnique({
      where: { userId_clubId: { userId: existingUser.id, clubId } },
    });
    if (isMember) return reply.status(409).send({ error: 'Already a member of this club' });
  }

  // Check for existing pending request
  const existing = await prisma.joinRequest.findUnique({
    where: { email_clubId: { email: body.email, clubId } },
  });
  if (existing) {
    if (existing.status === 'PENDING') return reply.status(409).send({ error: 'A join request is already pending' });
    if (existing.status === 'APPROVED') return reply.status(409).send({ error: 'Request already approved — try logging in' });
  }

  const passwordHash = await hashPassword(body.password);

  await prisma.joinRequest.upsert({
    where: { email_clubId: { email: body.email, clubId } },
    update: { name: body.name, passwordHash, message: body.message, status: 'PENDING' },
    create: { clubId, name: body.name, email: body.email, passwordHash, message: body.message },
  });

  // Notify club owner
  const owner = await prisma.clubMember.findFirst({
    where: { clubId, role: ClubRole.OWNER },
    include: { user: true },
  });
  if (owner) {
    await createNotification(
      owner.userId,
      'GENERAL',
      'New join request',
      `${body.name} wants to join ${club.name}`,
      `/clubs/${clubId}/members`
    );
  }

  return reply.status(201).send({ message: 'Join request submitted. You will be notified once approved.' });
}

// Protected: get pending requests for a club (owner/admin only)
export async function getJoinRequests(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  const requests = await prisma.joinRequest.findMany({
    where: { clubId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });
  return reply.send(requests);
}

// Protected: approve a request
export async function approveJoinRequest(req: FastifyRequest, reply: FastifyReply) {
  const { clubId, requestId } = req.params as { clubId: string; requestId: string };

  const joinReq = await prisma.joinRequest.findUnique({ where: { id: requestId } });
  if (!joinReq || joinReq.clubId !== clubId) return reply.status(404).send({ error: 'Request not found' });
  if (joinReq.status !== 'PENDING') return reply.status(400).send({ error: 'Request is not pending' });

  // Create or find user
  let user = await prisma.user.findUnique({ where: { email: joinReq.email } });
  if (!user) {
    user = await prisma.user.create({
      data: { email: joinReq.email, name: joinReq.name, passwordHash: joinReq.passwordHash },
    });
  }

  // Add as member
  await prisma.clubMember.upsert({
    where: { userId_clubId: { userId: user.id, clubId } },
    update: {},
    create: { userId: user.id, clubId, role: ClubRole.MEMBER },
  });

  await prisma.joinRequest.update({ where: { id: requestId }, data: { status: 'APPROVED' } });

  await logActivity(clubId, req.user!.userId, 'approved_join_request', 'JoinRequest', requestId, { name: joinReq.name });

  return reply.send({ message: `${joinReq.name} has been approved and can now log in.` });
}

// Protected: reject a request
export async function rejectJoinRequest(req: FastifyRequest, reply: FastifyReply) {
  const { clubId, requestId } = req.params as { clubId: string; requestId: string };

  const joinReq = await prisma.joinRequest.findUnique({ where: { id: requestId } });
  if (!joinReq || joinReq.clubId !== clubId) return reply.status(404).send({ error: 'Request not found' });

  await prisma.joinRequest.update({ where: { id: requestId }, data: { status: 'REJECTED' } });
  await logActivity(clubId, req.user!.userId, 'rejected_join_request', 'JoinRequest', requestId, { name: joinReq.name });

  return reply.send({ message: 'Request rejected.' });
}
