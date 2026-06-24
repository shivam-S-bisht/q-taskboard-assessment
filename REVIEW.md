# Code Review Report

This report outlines the top 4 issues found in the TaskBoard codebase, prioritized by business impact.

---

## 1. [CRITICAL] Broken Object Level Authorization (BOLA) / Authorization Bypass in Task Updates
* **File & Line**: [src/app/api/tasks/[id]/route.ts:16-38](file:///Users/shivam/dev/q-taskboard-assessment/src/app/api/tasks/[id]/route.ts#L16-L38)
* **Category**: Security
* **Severity**: CRITICAL
* **Description**: The `PATCH` endpoint for tasks does not verify project membership or user roles before executing task modifications. Any authenticated user can modify the details, assignees, or statuses of any task in the entire system, bypassing the application's workspace boundaries.
* **Recommended Fix**: Fetch the task first to determine its `projectId`, query the user's membership for that project, and verify that the user is authorized (role is `admin` or `member`) using the helper `canEditTasks`.

### Vulnerability in Action

Lina Joshi (`lina@example.com`, who is **not** a member of the "Q3 Launch" project) can successfully modify a task in "Q3 Launch" (task ID `cmqseabh6000xmf570mqlerlq`).

**Request:**
```bash
curl -s -X PATCH http://localhost:3000/api/tasks/cmqseabh6000xmf570mqlerlq \
  -H "Authorization: Bearer <Lina's JWT Token>" \
  -H "Content-Type: application/json" \
  -d '{"title": "AUTHORIZATION BYPASS PROOF"}'
```

**Response:**
```json
{
  "task": {
    "id": "cmqseabh6000xmf570mqlerlq",
    "projectId": "cmqseabgx0006mf5718kg2dx3",
    "title": "AUTHORIZATION BYPASS PROOF",
    "description": "Detail for: Update pricing page copy",
    "status": "todo",
    "assigneeId": null,
    "createdById": "cmqseabgr0000mf57gnp2rsk2",
    "position": 5,
    "createdAt": "2026-06-24T18:16:39.835Z",
    "updatedAt": "2026-06-24T18:21:31.094Z",
    "assignee": null
  }
}
```

---

## 2. [CRITICAL] SQL Injection Vulnerability in Task Search
* **File & Line**: [src/app/api/projects/[id]/tasks/route.ts:27-34](file:///Users/shivam/dev/q-taskboard-assessment/src/app/api/projects/[id]/tasks/route.ts#L27-L34)
* **Category**: Security
* **Severity**: CRITICAL
* **Description**: The search parameter `q` is directly concatenated into a raw SQL query executed via `prisma.$queryRawUnsafe`. This allows any project member to escape the query constraints and execute arbitrary SQL statements, potentially leaking sensitive data or altering database tables.
* **Recommended Fix**: Avoid raw string interpolation in SQL. Use Prisma's standard `$queryRaw` with parameterized templates or use the safe object-based Prisma Client query builder `prisma.task.findMany({ where: { projectId, OR: [ { title: { contains: q, mode: 'insensitive' } }, { description: { contains: q, mode: 'insensitive' } } ] } })`.

### Vulnerability in Action

An authenticated user can bypass the project boundary or inject statements to retrieve records across all projects by inputting a balanced single-quote string.

**Request:**
```bash
curl -s -G http://localhost:3000/api/projects/cmqseabgz000dmf57o72tvko7/tasks \
  -H "Authorization: Bearer <Lina's JWT Token>" \
  --data-urlencode "q=x%') OR 1=1 --"
```

**Response (Returns all tasks from all projects instead of only the specified project):**
```json
{
  "tasks": [
    {
      "id": "cmqseabh2000nmf57d1aqw8jk",
      "project_id": "cmqseabgx0006mf5718kg2dx3",
      "title": "Finalize launch date with marketing",
      ...
    },
    {
      "id": "cmqseabh80011mf57tpl4wv23",
      "project_id": "cmqseabgz000dmf57o72tvko7",
      "title": "Map current onboarding funnel",
      ...
    }
  ]
}
```

---

## 3. [HIGH] Missing Unique Constraint on User Email
* **File & Line**: [prisma/schema.prisma:25](file:///Users/shivam/dev/q-taskboard-assessment/prisma/schema.prisma#L25)
* **Category**: Data Integrity
* **Severity**: HIGH
* **Description**: The `User` model does not declare `email` as unique in the database schema. Even though the application checks for existing users on registration, concurrent requests can bypass this validation, leading to duplicate email accounts and incorrect login resolution.
* **Recommended Fix**: Add the `@unique` constraint to the `email` field in the database schema (`email String @unique`) and generate a corresponding Prisma migration.

---

## 4. [MEDIUM] Excessive Over-fetching of Tasks for Project Count
* **File & Line**: [src/app/api/projects/route.ts:10-21](file:///Users/shivam/dev/q-taskboard-assessment/src/app/api/projects/route.ts#L10-L21)
* **Category**: Performance
* **Severity**: MEDIUM
* **Description**: The project list endpoint fetches all tasks (`tasks: true`) for every project the user is a member of just to calculate the task count in memory (`m.project.tasks.length`). In production environments with hundreds or thousands of tasks per project, this results in high memory consumption and payload overhead.
* **Recommended Fix**: Optimize the Prisma query by leveraging the `_count` property (`_count: { select: { tasks: true } }`) to let the database handle the aggregation efficiently.
