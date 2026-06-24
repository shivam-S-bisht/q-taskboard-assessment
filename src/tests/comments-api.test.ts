import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/tasks/[id]/comments/route";
import { prisma } from "@/lib/prisma";
import { signToken } from "@/lib/jwt";
import bcrypt from "bcryptjs";

describe("GET & POST /api/tasks/[id]/comments authorization and sorting", () => {
  let projectAdmin: any;
  let projectViewer: any;
  let nonMember: any;
  let project: any;
  let task: any;

  beforeAll(async () => {
    // Clear db for clean run
    await prisma.comment.deleteMany();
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
        title: "Test Task",
        description: "Test Description",
        createdById: projectAdmin.id,
        status: "todo",
      },
    });
  });

  afterAll(async () => {
    await prisma.comment.deleteMany();
    await prisma.task.deleteMany();
    await prisma.membership.deleteMany();
    await prisma.project.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  const makeGetRequest = async (taskId: string, token: string) => {
    const req = new NextRequest(`http://localhost:3000/api/tasks/${taskId}/comments`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    return GET(req, { params: Promise.resolve({ id: taskId }) });
  };

  const makePostRequest = async (taskId: string, body: any, token: string) => {
    const req = new NextRequest(`http://localhost:3000/api/tasks/${taskId}/comments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    return POST(req, { params: Promise.resolve({ id: taskId }) });
  };

  it("blocks non-members from reading comments", async () => {
    const token = signToken({ userId: nonMember.id, email: nonMember.email });
    const res = await makeGetRequest(task.id, token);
    expect(res.status).toBe(403);
  });

  it("blocks non-members from posting comments", async () => {
    const token = signToken({ userId: nonMember.id, email: nonMember.email });
    const res = await makePostRequest(task.id, { body: "Hello World" }, token);
    expect(res.status).toBe(403);
  });

  it("blocks viewers from posting comments", async () => {
    const token = signToken({ userId: projectViewer.id, email: projectViewer.email });
    const res = await makePostRequest(task.id, { body: "Hello World" }, token);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/viewers cannot post comments/i);
  });

  it("allows viewers to read comments", async () => {
    const token = signToken({ userId: projectViewer.id, email: projectViewer.email });
    const res = await makeGetRequest(task.id, token);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.comments).toBeInstanceOf(Array);
  });

  it("allows admins to post comments, and returns them chronologically", async () => {
    const token = signToken({ userId: projectAdmin.id, email: projectAdmin.email });

    // Post comment 1
    const res1 = await makePostRequest(task.id, { body: "First Comment" }, token);
    expect(res1.status).toBe(201);
    const c1 = await res1.json();
    expect(c1.comment.body).toBe("First Comment");
    expect(c1.comment.author.name).toBe("Admin User");

    // Sleep briefly to ensure distinct timestamps
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Post comment 2
    const res2 = await makePostRequest(task.id, { body: "Second Comment" }, token);
    expect(res2.status).toBe(201);

    // Read comments
    const readRes = await makeGetRequest(task.id, token);
    expect(readRes.status).toBe(200);
    const json = await readRes.json();
    expect(json.comments.length).toBe(2);
    expect(json.comments[0].body).toBe("First Comment");
    expect(json.comments[1].body).toBe("Second Comment");
  });
});
