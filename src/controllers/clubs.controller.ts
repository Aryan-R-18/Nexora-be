import { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../config/prisma';
import { ClubRole } from '@prisma/client';
import { z } from 'zod';
import { logActivity } from '../utils/activity';

const createClubSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
});

export async function getMyClubs(req: FastifyRequest, reply: FastifyReply) {
  const memberships = await prisma.clubMember.findMany({
    where: { userId: req.user!.userId },
    include: {
      club: { include: { _count: { select: { members: true, meetings: true, tasks: true } } } },
    },
  });
  return reply.send(memberships.map((m) => ({ ...m.club, role: m.role })));
}

export async function createClub(req: FastifyRequest, reply: FastifyReply) {
  const body = createClubSchema.parse(req.body);
  const club = await prisma.club.create({
    data: {
      ...body,
      members: { create: { userId: req.user!.userId, role: ClubRole.OWNER } },
    },
    include: { _count: { select: { members: true, meetings: true, tasks: true } } },
  });
  return reply.status(201).send(club);
}

export async function getClub(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  const club = await prisma.club.findUnique({
    where: { id: clubId },
    include: {
      members: {
        include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
        orderBy: { joinedAt: 'asc' },
      },
      _count: { select: { meetings: true, tasks: true } },
    },
  });
  if (!club) return reply.status(404).send({ error: 'Club not found' });
  return reply.send(club);
}

export async function updateClub(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  const body = createClubSchema.partial().parse(req.body);
  const club = await prisma.club.update({ where: { id: clubId }, data: body });
  await logActivity(clubId, req.user!.userId, 'updated_club', 'Club', club.id);
  return reply.send(club);
}

export async function deleteClub(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  await prisma.club.delete({ where: { id: clubId } });
  return reply.status(204).send();
}

export async function inviteMember(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  const { email, role } = req.body as { email: string; role?: ClubRole };
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return reply.status(404).send({ error: 'User not found' });

  const existing = await prisma.clubMember.findUnique({
    where: { userId_clubId: { userId: user.id, clubId } },
  });
  if (existing) return reply.status(409).send({ error: 'User is already a member' });

  const member = await prisma.clubMember.create({
    data: { clubId, userId: user.id, role: role ?? ClubRole.MEMBER },
    include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
  });
  await logActivity(clubId, req.user!.userId, 'invited_member', 'ClubMember', member.id, { name: user.name });
  return reply.status(201).send(member);
}

export async function updateMemberRole(req: FastifyRequest, reply: FastifyReply) {
  const { clubId, userId } = req.params as { clubId: string; userId: string };
  const { role } = req.body as { role: ClubRole };
  const member = await prisma.clubMember.update({
    where: { userId_clubId: { userId, clubId } },
    data: { role },
    include: { user: { select: { id: true, name: true } } },
  });
  return reply.send(member);
}

export async function removeMember(req: FastifyRequest, reply: FastifyReply) {
  const { clubId, userId } = req.params as { clubId: string; userId: string };
  await prisma.clubMember.delete({ where: { userId_clubId: { userId, clubId } } });
  return reply.status(204).send();
}
