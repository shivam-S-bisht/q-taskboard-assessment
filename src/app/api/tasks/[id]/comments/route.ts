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

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized();

  const { id: taskId } = await params;

  const existing = await prisma.task.findUnique({ where: { id: taskId } });
  if (!existing) return notFound("task not found");

  const membership = await getProjectMembership(user.id, existing.projectId);
  if (!membership) return forbidden("you are not a member of this project");

  const comments = await prisma.comment.findMany({
    where: { taskId },
    include: {
      author: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  return NextResponse.json({ comments });
}

export async function POST(req: NextRequest, { params }: Params) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized();

  const { id: taskId } = await params;

  const existing = await prisma.task.findUnique({ where: { id: taskId } });
  if (!existing) return notFound("task not found");

  const membership = await getProjectMembership(user.id, existing.projectId);
  if (!membership) return forbidden("you are not a member of this project");
  if (!canEditTasks(membership.role)) {
    return forbidden("viewers cannot post comments");
  }

  const json = await req.json().catch(() => null);
  if (!json || typeof json.body !== "string" || !json.body.trim()) {
    return badRequest("comment body is required");
  }

  const comment = await prisma.$transaction(async (tx) => {
    const newComment = await tx.comment.create({
      data: {
        taskId,
        authorId: user.id,
        body: json.body.trim(),
      },
      include: {
        author: { select: { id: true, name: true, email: true } },
      },
    });

    await tx.activity.create({
      data: {
        projectId: existing.projectId,
        userId: user.id,
        action: "comment_added",
        details: {
          taskId,
          taskTitle: existing.title,
          commentId: newComment.id,
          commentSnippet: newComment.body.length > 60 ? newComment.body.slice(0, 60) + "..." : newComment.body,
        },
      },
    });

    return newComment;
  });

  return NextResponse.json({ comment }, { status: 201 });
}
