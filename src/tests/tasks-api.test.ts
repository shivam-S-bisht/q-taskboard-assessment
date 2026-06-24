import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { PATCH } from "@/app/api/tasks/[id]/route";
import { prisma } from "@/lib/prisma";
import { signToken } from "@/lib/jwt";
import bcrypt from "bcryptjs";

describe("PATCH /api/tasks/[id] authorization", () => {
  let projectAdmin: any;
  let projectViewer: any;
  let nonMember: any;
  let project: any;
  let task: any;

  beforeAll(async () => {
    // Clear db for clean run
    await prisma.task.deleteMany();
    await prisma.membership.deleteMany();
    await prisma.project.deleteMany();
    await prisma.user.deleteMany();

    const passwordHash = await bcrypt.hash("password123", 1);

    // Create users
    projectAdmin = await prisma.user.create({
      data: { email: "admin@test.com", name: "Admin User", passwordHash },
    });
    projectViewer = await prisma.user.create({
      data: { email: "viewer@test.com", name: "Viewer User", passwordHash },
    });
    nonMember = await prisma.user.create({
      data: { email: "nonmember@test.com", name: "Non-member User", passwordHash },
    });

    // Create project
    project = await prisma.project.create({
      data: {
        name: "Test Project",
        ownerId: projectAdmin.id,
        memberships: {
          create: [
            { userId: projectAdmin.id, role: "admin" },
            { userId: projectViewer.id, role: "viewer" },
          ],
        },
      },
    });

    // Create task
    task = await prisma.task.create({
      data: {
        projectId: project.id,
        title: "Initial Task Title",
        description: "Initial Description",
        createdById: projectAdmin.id,
        status: "todo",
      },
    });
  });

  afterAll(async () => {
    await prisma.task.deleteMany();
    await prisma.membership.deleteMany();
    await prisma.project.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  const makePatchRequest = async (taskId: string, body: any, token: string) => {
    const req = new NextRequest(`http://localhost:3000/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    return PATCH(req, { params: Promise.resolve({ id: taskId }) });
  };

  it("blocks non-project-members from updating the task", async () => {
    const token = signToken({ userId: nonMember.id, email: nonMember.email });
    const res = await makePatchRequest(task.id, { title: "Hacked Title" }, token);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/member/i);

    // Verify task was not updated
    const fetched = await prisma.task.findUnique({ where: { id: task.id } });
    expect(fetched?.title).toBe("Initial Task Title");
  });

  it("blocks viewers from updating the task", async () => {
    const token = signToken({ userId: projectViewer.id, email: projectViewer.email });
    const res = await makePatchRequest(task.id, { title: "Viewer Hack" }, token);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/view/i);

    // Verify task was not updated
    const fetched = await prisma.task.findUnique({ where: { id: task.id } });
    expect(fetched?.title).toBe("Initial Task Title");
  });

  it("allows admins to update the task", async () => {
    const token = signToken({ userId: projectAdmin.id, email: projectAdmin.email });
    const res = await makePatchRequest(task.id, { title: "Admin Updated Title" }, token);
    expect(res.status).toBe(200);

    // Verify task was updated
    const fetched = await prisma.task.findUnique({ where: { id: task.id } });
    expect(fetched?.title).toBe("Admin Updated Title");
  });
});
