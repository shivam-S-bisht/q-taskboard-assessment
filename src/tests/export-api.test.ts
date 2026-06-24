import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/projects/[id]/export/route";
import { prisma } from "@/lib/prisma";
import { signToken } from "@/lib/jwt";
import bcrypt from "bcryptjs";
import { airtable as mockAirtable } from "@/lib/airtable-mock";
import * as airtableLib from "@/lib/airtable";

describe("POST /api/projects/[id]/export", () => {
  let projectAdmin: any;
  let projectViewer: any;
  let projectMember: any;
  let nonMember: any;
  let project: any;
  let task1: any;
  let task2: any;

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
    projectMember = await prisma.user.create({
      data: { email: "member@test.com", name: "Member User", passwordHash },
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
        name: "Export Project",
        ownerId: projectAdmin.id,
        memberships: {
          create: [
            { userId: projectAdmin.id, role: "admin" },
            { userId: projectMember.id, role: "member" },
            { userId: projectViewer.id, role: "viewer" },
          ],
        },
      },
    });

    // Create tasks
    task1 = await prisma.task.create({
      data: {
        projectId: project.id,
        title: "Task 1",
        description: "Description 1",
        createdById: projectAdmin.id,
        status: "todo",
      },
    });

    task2 = await prisma.task.create({
      data: {
        projectId: project.id,
        title: "Task 2",
        description: "Description 2",
        createdById: projectAdmin.id,
        status: "in_progress",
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

  beforeEach(() => {
    mockAirtable.__reset();
    vi.restoreAllMocks();
  });

  const makeExportRequest = async (projectId: string, token?: string) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const req = new NextRequest(`http://localhost:3000/api/projects/${projectId}/export`, {
      method: "POST",
      headers,
    });
    return POST(req, { params: Promise.resolve({ id: projectId }) });
  };

  it("blocks unauthorized users (missing token)", async () => {
    const res = await makeExportRequest(project.id);
    expect(res.status).toBe(401);
  });

  it("blocks non-project-members from exporting", async () => {
    const token = signToken({ userId: nonMember.id, email: nonMember.email });
    const res = await makeExportRequest(project.id, token);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/member/i);
  });

  it("blocks viewers from exporting the tasks", async () => {
    const token = signToken({ userId: projectViewer.id, email: projectViewer.email });
    const res = await makeExportRequest(project.id, token);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/viewer/i);
  });

  it("allows members to export tasks", async () => {
    const token = signToken({ userId: projectMember.id, email: projectMember.email });
    const res = await makeExportRequest(project.id, token);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.exported).toBe(2);
    expect(json.failed).toBe(0);

    // Verify tasks are exported to the mock table
    const records = mockAirtable.__getRecords();
    expect(records.length).toBe(2);
    expect(records.find((r) => r.fields.TaskId === task1.id)).toBeDefined();
    expect(records.find((r) => r.fields.TaskId === task2.id)).toBeDefined();
  });

  it("allows admins to export tasks and ensures export is idempotent", async () => {
    const token = signToken({ userId: projectAdmin.id, email: projectAdmin.email });

    // First export
    const res1 = await makeExportRequest(project.id, token);
    expect(res1.status).toBe(200);
    expect(mockAirtable.__getRecordCount()).toBe(2);

    // Second export
    const res2 = await makeExportRequest(project.id, token);
    expect(res2.status).toBe(200);
    const json = await res2.json();
    expect(json.success).toBe(true);
    expect(json.exported).toBe(2);

    // Should still have exactly 2 records (upsert behavior)
    expect(mockAirtable.__getRecordCount()).toBe(2);
  });

  it("does not fail the entire export if a single record fails", async () => {
    const token = signToken({ userId: projectAdmin.id, email: projectAdmin.email });

    // Mock airtable.create implementation to fail for task1 but succeed for task2
    const originalCreate = mockAirtable.create.bind(mockAirtable);
    vi.spyOn(mockAirtable, "create").mockImplementation(async (input) => {
      if (input.id === task1.id) {
        throw new Error("Failed to insert task1");
      }
      return originalCreate(input);
    });

    const res = await makeExportRequest(project.id, token);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.success).toBe(false);
    expect(json.exported).toBe(1);
    expect(json.failed).toBe(1);
    expect(json.errors.length).toBe(1);
    expect(json.errors[0].taskId).toBe(task1.id);
    expect(json.errors[0].error).toContain("Failed to insert task1");

    // Only task2 should have successfully been written to mock db
    expect(mockAirtable.__getRecordCount()).toBe(1);
    expect(mockAirtable.__getRecords()[0].id).toBe(task2.id);
  });

  it("retries transient failures and eventually succeeds/fails based on result", async () => {
    const token = signToken({ userId: projectAdmin.id, email: projectAdmin.email });

    let callCount = 0;
    // Mock the mockAirtable.create to fail on first attempt and succeed on second attempt
    vi.spyOn(mockAirtable, "create").mockImplementation(async (input) => {
      callCount++;
      if (callCount === 1) {
        throw new Error("Simulated rate-limit");
      }
      // Return standard structure on success
      return {
        id: input.id || "test",
        fields: input.fields,
        createdTime: new Date().toISOString(),
      };
    });

    const res = await makeExportRequest(project.id, token);
    expect(res.status).toBe(200);
    const json = await res.json();

    // With task1 and task2:
    // First call (task1): attempt 1 throws transient error. Retries. Attempt 2 succeeds. (2 calls)
    // Second call (task2): attempt 1 succeeds. (1 call, total 3 calls)
    expect(callCount).toBe(3);
    expect(json.success).toBe(true);
    expect(json.exported).toBe(2);
  });

  it("returns 500 when Airtable configuration is missing", async () => {
    const originalEnv = process.env.NODE_ENV;
    const originalApiKey = process.env.AIRTABLE_API_KEY;
    const originalBaseId = process.env.AIRTABLE_BASE_ID;

    // Temporarily unset env variables and set NODE_ENV to production to bypass test mock check
    // @ts-ignore
    process.env.NODE_ENV = "production";
    delete process.env.AIRTABLE_API_KEY;
    delete process.env.AIRTABLE_BASE_ID;

    try {
      const token = signToken({ userId: projectAdmin.id, email: projectAdmin.email });
      const res = await makeExportRequest(project.id, token);
      expect(res.status).toBe(500);
      const json = await res.json();
      expect(json.error).toContain("configuration or environment variables are not set");
    } finally {
      // Restore env
      // @ts-ignore
      process.env.NODE_ENV = originalEnv;
      process.env.AIRTABLE_API_KEY = originalApiKey;
      process.env.AIRTABLE_BASE_ID = originalBaseId;
    }
  });
});
