import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  getCurrentUser,
  unauthorized,
  forbidden,
  getProjectMembership,
  canEditTasks,
} from "@/lib/auth";
import { exportTasksToAirtable } from "@/lib/airtable";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized();

  const { id: projectId } = await params;
  const membership = await getProjectMembership(user.id, projectId);
  if (!membership) return forbidden("you are not a member of this project");
  if (!canEditTasks(membership.role)) {
    return forbidden("viewers cannot export tasks");
  }

  const apiKey = process.env.AIRTABLE_API_KEY;
  const baseId = process.env.AIRTABLE_BASE_ID;
  const isTest = process.env.NODE_ENV === "test";

  // Check if credentials are missing
  if (!isTest && (!apiKey || !baseId)) {
    return NextResponse.json(
      { error: "Server error: Airtable API configuration or environment variables are not set. Please try again after some time." },
      { status: 500 }
    );
  }

  // Fetch all tasks for this project
  const tasks = await prisma.task.findMany({
    where: { projectId },
    include: {
      assignee: { select: { name: true, email: true } },
    },
    orderBy: [{ status: "asc" }, { position: "asc" }],
  });

  try {
    const result = await exportTasksToAirtable(tasks);
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { error: "Server error: Airtable API is unreachable. Please try again after some time." },
      { status: 500 }
    );
  }
}
