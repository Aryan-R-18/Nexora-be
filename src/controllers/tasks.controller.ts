import { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../config/prisma';
import { z } from 'zod';
import { logActivity } from '../utils/activity';
import { createNotification } from '../utils/notifications';

const taskSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  status: z.enum(['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED']).optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  dueDate: z.string().datetime().optional().nullable(),
  assigneeId: z.string().uuid().optional().nullable(),
  meetingId: z.string().uuid().optional().nullable(),
});

const commentSchema = z.object({ content: z.string().min(1) });

export async function getTasks(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  const { status, assigneeId, priority } = req.query as Record<string, string | undefined>;
  const tasks = await prisma.task.findMany({
    where: {
      clubId,
      ...(status ? { status: status as any } : {}),
      ...(assigneeId ? { assigneeId } : {}),
      ...(priority ? { priority: priority as any } : {}),
    },
    include: {
      assignee: { select: { id: true, name: true, avatarUrl: true } },
      createdBy: { select: { id: true, name: true } },
      _count: { select: { comments: true } },
    },
    orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
  });
  return reply.send(tasks);
}

export async function createTask(req: FastifyRequest, reply: FastifyReply) {
  const { clubId } = req.params as { clubId: string };
  const body = taskSchema.parse(req.body);
  const task = await prisma.task.create({
    data: {
      ...body,
      clubId,
      createdById: req.user!.userId,
      dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
    },
    include: {
      assignee: { select: { id: true, name: true, avatarUrl: true } },
      createdBy: { select: { id: true, name: true } },
    },
  });
  await logActivity(clubId, req.user!.userId, 'created_task', 'Task', task.id, { title: task.title });
  if (task.assigneeId && task.assigneeId !== req.user!.userId) {
    await createNotification(task.assigneeId, 'TASK_ASSIGNED', 'New task assigned', `You've been assigned: ${task.title}`, `/tasks/${clubId}`);
  }
  return reply.status(201).send(task);
}

export async function getTask(req: FastifyRequest, reply: FastifyReply) {
  const { taskId } = req.params as { taskId: string };
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      assignee: { select: { id: true, name: true, avatarUrl: true } },
      createdBy: { select: { id: true, name: true } },
      comments: {
        include: { author: { select: { id: true, name: true, avatarUrl: true } } },
        orderBy: { createdAt: 'asc' },
      },
      history: {
        include: { user: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!task) return reply.status(404).send({ error: 'Task not found' });
  return reply.send(task);
}

export async function updateTask(req: FastifyRequest, reply: FastifyReply) {
  const { clubId, taskId } = req.params as { clubId: string; taskId: string };
  const body = taskSchema.partial().parse(req.body);
  const current = await prisma.task.findUnique({ where: { id: taskId } });
  if (!current) return reply.status(404).send({ error: 'Task not found' });

  const task = await prisma.task.update({
    where: { id: taskId },
    data: { ...body, dueDate: body.dueDate ? new Date(body.dueDate) : body.dueDate === null ? null : undefined },
    include: {
      assignee: { select: { id: true, name: true, avatarUrl: true } },
      createdBy: { select: { id: true, name: true } },
    },
  });

  const trackedFields = ['status', 'priority', 'assigneeId'] as const;
  for (const field of trackedFields) {
    if (body[field] !== undefined && body[field] !== (current as any)[field]) {
      await prisma.taskHistory.create({
        data: { taskId, userId: req.user!.userId, field, oldValue: String((current as any)[field] ?? ''), newValue: String(body[field] ?? '') },
      });
    }
  }

  await logActivity(clubId, req.user!.userId, 'updated_task', 'Task', task.id, { title: task.title });
  if (body.assigneeId && body.assigneeId !== current.assigneeId && body.assigneeId !== req.user!.userId) {
    await createNotification(body.assigneeId, 'TASK_ASSIGNED', 'Task assigned to you', `You've been assigned: ${task.title}`, `/tasks/${clubId}`);
  }
  return reply.send(task);
}

export async function deleteTask(req: FastifyRequest, reply: FastifyReply) {
  const { taskId } = req.params as { taskId: string };
  await prisma.task.delete({ where: { id: taskId } });
  return reply.status(204).send();
}

export async function getComments(req: FastifyRequest, reply: FastifyReply) {
  const { taskId } = req.params as { taskId: string };
  const comments = await prisma.taskComment.findMany({
    where: { taskId },
    include: { author: { select: { id: true, name: true, avatarUrl: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return reply.send(comments);
}

export async function addComment(req: FastifyRequest, reply: FastifyReply) {
  const { clubId, taskId } = req.params as { clubId: string; taskId: string };
  const { content } = commentSchema.parse(req.body);
  const comment = await prisma.taskComment.create({
    data: { taskId, authorId: req.user!.userId, content },
    include: { author: { select: { id: true, name: true, avatarUrl: true } } },
  });
  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (task?.assigneeId && task.assigneeId !== req.user!.userId) {
    await createNotification(task.assigneeId, 'TASK_COMMENT', 'New comment on your task', `${comment.author.name} commented on: ${task.title}`, `/tasks/${clubId}`);
  }
  return reply.status(201).send(comment);
}

export async function deleteComment(req: FastifyRequest, reply: FastifyReply) {
  const { commentId } = req.params as { commentId: string };
  const comment = await prisma.taskComment.findUnique({ where: { id: commentId } });
  if (!comment) return reply.status(404).send({ error: 'Comment not found' });
  if (comment.authorId !== req.user!.userId) return reply.status(403).send({ error: 'Forbidden' });
  await prisma.taskComment.delete({ where: { id: commentId } });
  return reply.status(204).send();
}
