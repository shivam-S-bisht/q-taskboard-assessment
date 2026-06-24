import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { GET as getActivities } from "@/app/api/projects/[id]/activities/route";
import { POST as createTask } from "@/app/api/projects/[id]/tasks/route";
import { PATCH as updateTask } from "@/app/api/tasks/[id]/route";
import { POST as addComment } from "@/app/api/tasks/[id]/comments/route";
import { prisma } from "@/lib/prisma";
import { signToken } from "@/lib/jwt";
import bcrypt from "bcryptjs";

describe("Project Activities API", () => {
  let admin: any;
  let viewer: any;
  let nonMember: any;
  let project: any;
  let anotherProject: any;
  let adminToken: string;
  let viewerToken: string;
  let nonMemberToken: string;

  beforeAll(async () => {
    // Clear DB
    await prisma.activity.deleteMany();
    await prisma.comment.deleteMany();
    await prisma.task.deleteMany();
    await prisma.membership.deleteMany();
    await prisma.project.deleteMany();
    await prisma.user.deleteMany();

    const passwordHash = await bcrypt.hash("password123", 1);

    admin = await prisma.user.create({
      data: { email: "admin@test.com", name: "Admin User", passwordHash },
    });
    viewer = await prisma.user.create({
      data: { email: "viewer@test.com", name: "Viewer User", passwordHash },
    });
    nonMember = await prisma.user.create({
      data: { email: "nonmember@test.com", name: "Non Member User", passwordHash },
    });

    adminToken = signToken({ userId: admin.id, email: admin.email });
    viewerToken = signToken({ userId: viewer.id, email: viewer.email });
    nonMemberToken = signToken({ userId: nonMember.id, email: nonMember.email });

    project = await prisma.project.create({
      data: {
        name: "Audit Log Project",
        ownerId: admin.id,
        memberships: {
          create: [
            { userId: admin.id, role: "admin" },
            { userId: viewer.id, role: "viewer" },
          ],
        },
      },
    });

    anotherProject = await prisma.project.create({
      data: {
        name: "Another Project",
        ownerId: admin.id,
        memberships: {
          create: [{ userId: admin.id, role: "admin" }],
        },
      },
    });
  });

  afterAll(async () => {
    await prisma.activity.deleteMany();
    await prisma.comment.deleteMany();
    await prisma.task.deleteMany();
    await prisma.membership.deleteMany();
    await prisma.project.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  const makeGetActivitiesRequest = async (projectId: string, token: string) => {
    const req = new NextRequest(`http://localhost:3000/api/projects/${projectId}/activities`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    return getActivities(req, { params: Promise.resolve({ id: projectId }) });
  };

  it("blocks non-members from reading project activities", async () => {
    const res = await makeGetActivitiesRequest(project.id, nonMemberToken);
    expect(res.status).toBe(403);
  });

  it("allows project members (admins & viewers) to read project activities", async () => {
    const resAdmin = await makeGetActivitiesRequest(project.id, adminToken);
    expect(resAdmin.status).toBe(200);

    const resViewer = await makeGetActivitiesRequest(project.id, viewerToken);
    expect(resViewer.status).toBe(200);
  });

  it("should record activities in transactions and return them most recent first", async () => {
    // 1. Create a task
    const reqCreate = new NextRequest(`http://localhost:3000/api/projects/${project.id}/tasks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ title: "Audit Task", status: "todo" }),
    });
    const resCreate = await createTask(reqCreate, { params: Promise.resolve({ id: project.id }) });
    expect(resCreate.status).toBe(201);
    const { task } = await resCreate.json();

    // Sleep briefly to separate timestamps
    await new Promise((r) => setTimeout(r, 50));

    // 2. Change status
    const reqUpdateStatus = new NextRequest(`http://localhost:3000/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: "in_progress" }),
    });
    const resUpdateStatus = await updateTask(reqUpdateStatus, { params: Promise.resolve({ id: task.id }) });
    expect(resUpdateStatus.status).toBe(200);

    await new Promise((r) => setTimeout(r, 50));

    // 3. Assign task
    const reqUpdateAssignee = new NextRequest(`http://localhost:3000/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ assigneeId: viewer.id }),
    });
    const resUpdateAssignee = await updateTask(reqUpdateAssignee, { params: Promise.resolve({ id: task.id }) });
    expect(resUpdateAssignee.status).toBe(200);

    await new Promise((r) => setTimeout(r, 50));

    // 4. Add comment
    const reqComment = new NextRequest(`http://localhost:3000/api/tasks/${task.id}/comments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ body: "This is an audit test comment." }),
    });
    const resComment = await addComment(reqComment, { params: Promise.resolve({ id: task.id }) });
    expect(resComment.status).toBe(201);

    // Fetch activities for the project
    const resActivities = await makeGetActivitiesRequest(project.id, adminToken);
    expect(resActivities.status).toBe(200);
    const { activities } = await resActivities.json();

    // Verify we have 4 activities, ordered most recent first
    expect(activities.length).toBe(4);

    // Activity 1 (most recent): comment_added
    expect(activities[0].action).toBe("comment_added");
    expect(activities[0].details.taskTitle).toBe("Audit Task");
    expect(activities[0].details.commentSnippet).toBe("This is an audit test comment.");
    expect(activities[0].user.name).toBe("Admin User");

    // Activity 2: assignee_changed
    expect(activities[1].action).toBe("assignee_changed");
    expect(activities[1].details.newAssigneeId).toBe(viewer.id);
    expect(activities[1].details.newAssigneeName).toBe("Viewer User");

    // Activity 3: status_changed
    expect(activities[2].action).toBe("status_changed");
    expect(activities[2].details.oldStatus).toBe("todo");
    expect(activities[2].details.newStatus).toBe("in_progress");

    // Activity 4: task_created
    expect(activities[3].action).toBe("task_created");
    expect(activities[3].details.taskTitle).toBe("Audit Task");

    // Check scoping: another project should have 0 activities
    const resOther = await makeGetActivitiesRequest(anotherProject.id, adminToken);
    expect(resOther.status).toBe(200);
    const otherJson = await resOther.json();
    expect(otherJson.activities.length).toBe(0);
  });
});
