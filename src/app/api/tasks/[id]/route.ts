import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  getCurrentUser,
  unauthorized,
  forbidden,
  notFound,
  badRequest,
  getProjectMembership,
  canEditTasks,
} from "@/lib/auth";
import { updateTaskSchema } from "@/schemas/task";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized();

  const { id } = await params;

  const body = await req.json().catch(() => null);
  const parsed = updateTaskSchema.safeParse(body);
  if (!parsed.success) return badRequest("invalid input", parsed.error.flatten());

  const existing = await prisma.task.findUnique({ where: { id } });
  if (!existing) return notFound("task not found");

  const membership = await getProjectMembership(user.id, existing.projectId);
  if (!membership) return forbidden("you are not a member of this project");
  if (!canEditTasks(membership.role)) {
    return forbidden("viewers cannot edit tasks");
  }

  const statusChanged = parsed.data.status !== undefined && parsed.data.status !== existing.status;
  const assigneeChanged = parsed.data.assigneeId !== undefined && parsed.data.assigneeId !== existing.assigneeId;

  let newAssigneeName: string | null = null;
  if (assigneeChanged && parsed.data.assigneeId) {
    const assigneeUser = await prisma.user.findUnique({
      where: { id: parsed.data.assigneeId },
      select: { name: true },
    });
    newAssigneeName = assigneeUser?.name ?? null;
  }

  const task = await prisma.$transaction(async (tx) => {
    const updatedTask = await tx.task.update({
      where: { id },
      data: parsed.data,
      include: {
        assignee: { select: { id: true, name: true, email: true } },
      },
    });

    if (statusChanged) {
      await tx.activity.create({
        data: {
          projectId: existing.projectId,
          userId: user.id,
          action: "status_changed",
          details: {
            taskId: id,
            taskTitle: existing.title,
            oldStatus: existing.status,
            newStatus: updatedTask.status,
          },
        },
      });
    }

    if (assigneeChanged) {
      await tx.activity.create({
        data: {
          projectId: existing.projectId,
          userId: user.id,
          action: "assignee_changed",
          details: {
            taskId: id,
            taskTitle: existing.title,
            oldAssigneeId: existing.assigneeId,
            newAssigneeId: updatedTask.assigneeId,
            newAssigneeName,
          },
        },
      });
    }

    return updatedTask;
  });

  return NextResponse.json({ task });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized();

  const { id } = await params;

  const existing = await prisma.task.findUnique({ where: { id } });
  if (!existing) return notFound("task not found");

  const membership = await getProjectMembership(user.id, existing.projectId);
  if (!membership) return forbidden("you are not a member of this project");
  if (!canEditTasks(membership.role)) {
    return forbidden("viewers cannot delete tasks");
  }

  await prisma.task.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
