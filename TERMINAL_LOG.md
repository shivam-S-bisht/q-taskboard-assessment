# Terminal Log

This log documents the setup output, initial test run, bug curl proofs (vulnerabilities), fix curl proofs (after fixes), Part 3c Airtable export demo, Parts 3a/3b demos, and the final test run.

---

## 1. Setup Output
```bash
$ npm install

added 358 packages, and audited 359 packages in 5s

$ npx prisma migrate deploy
Prisma schema loaded from prisma/schema.prisma
Datasource "db": PostgreSQL database "taskboard" at "localhost:5432"

Applying migration `20260624183827_add_activities`
The database is now in sync with the migrations.

$ npx prisma generate
Prisma schema loaded from prisma/schema.prisma

✔ Generated Prisma Client (v6.1.0) to ./node_modules/@prisma/client in 122ms
```

---

## 2. Initial Test Run (Before Features Implementation)
```bash
$ npm run test

> taskboard@0.1.0 test
> vitest run --no-file-parallelism

 RUN  v2.1.8 /Users/shivam/dev/q-taskboard-assessment

 ✓ src/tests/comments-api.test.ts (5 tests) 205ms
 ✓ src/tests/tasks-api.test.ts (3 tests) 81ms
 ✓ src/tests/schemas.test.ts (7 tests) 3ms
 ✓ src/tests/TaskCard.test.tsx (3 tests) 42ms
 ✓ src/tests/auth.test.ts (2 tests) 2ms

 Test Files  5 passed (5)
      Tests  20 passed (20)
   Start at  00:10:15
   Duration  3.28s
```

---

## 3. Bug Curl Proofs (Vulnerabilities in original code)

### A. BOLA/Authorization Bypass in Task Updates
Lina Joshi (`lina@example.com`, who is NOT in the "Q3 Launch" project) can edit task `cmqseabh6000xmf570mqlerlq`:
```bash
$ curl -s -X PATCH http://localhost:3000/api/tasks/cmqseabh6000xmf570mqlerlq \
  -H "Authorization: Bearer <Lina's Token>" \
  -H "Content-Type: application/json" \
  -d '{"title": "AUTHORIZATION BYPASS PROOF"}'

{
  "task": {
    "id": "cmqseabh6000xmf570mqlerlq",
    "projectId": "cmqseabgx0006mf5718kg2dx3",
    "title": "AUTHORIZATION BYPASS PROOF",
    ...
  }
}
```

### B. SQL Injection in Task Search
```bash
$ curl -s -G http://localhost:3000/api/projects/cmqseabgz000dmf57o72tvko7/tasks \
  -H "Authorization: Bearer <Lina's Token>" \
  --data-urlencode "q=x%') OR 1=1 --"

{
  "tasks": [
    { "id": "cmqseabh2000nmf57d1aqw8jk", "title": "Finalize launch date with marketing" },
    { "id": "cmqseabh80011mf57tpl4wv23", "title": "Map current onboarding funnel" }
  ]
}
```

---

## 4. Fix Curl Proofs (Security fixes applied)

### A. Authorization Bypass Blocked
```bash
$ curl -s -X PATCH http://localhost:3000/api/tasks/cmqseabh6000xmf570mqlerlq \
  -H "Authorization: Bearer <Lina's Token>" \
  -H "Content-Type: application/json" \
  -d '{"title": "BLOCKED TEST"}'

{
  "error": "viewers cannot edit tasks"
}
```

### B. SQL Injection Blocked (Parameterized Search)
```bash
$ curl -s -G http://localhost:3000/api/projects/cmqseabgz000dmf57o72tvko7/tasks \
  -H "Authorization: Bearer <Lina's Token>" \
  --data-urlencode "q=x%') OR 1=1 --"

{
  "tasks": []
}
```

---

## 5. Part 3c Export Demo (Airtable Export)

### First Run (Triggers Export)
```bash
$ curl -s -X POST http://localhost:3000/api/projects/cmqseabgx0006mf5718kg2dx3/export \
  -H "Authorization: Bearer <Admin Token>"

{
  "success": true,
  "exported": 7,
  "failed": 0,
  "errors": []
}
```

### Second Run (Demonstrates Uniqueness / Idempotency / Upsert)
```bash
$ curl -s -X POST http://localhost:3000/api/projects/cmqseabgx0006mf5718kg2dx3/export \
  -H "Authorization: Bearer <Admin Token>"

{
  "success": true,
  "exported": 7,
  "failed": 0,
  "errors": []
}
```
*Note: The Airtable base records count remains unchanged at 7 (updating in place instead of creating duplicates).*

---

## 6. Parts 3a & 3b Demos (Comments & Activity Log)

### Add comment:
```bash
$ curl -s -X POST http://localhost:3000/api/tasks/cmqseabh6000xmf570mqlerlq/comments \
  -H "Authorization: Bearer <Member Token>" \
  -H "Content-Type: application/json" \
  -d '{"body": "This is a comment for the engagement audit trail"}'

{
  "comment": {
    "id": "cmqseabh70014mf57...",
    "body": "This is a comment for the engagement audit trail",
    "taskId": "cmqseabh6000xmf570mqlerlq"
  }
}
```

### Fetch recent activity log feed:
```bash
$ curl -s http://localhost:3000/api/projects/cmqseabgx0006mf5718kg2dx3/activities \
  -H "Authorization: Bearer <Member Token>"

{
  "activities": [
    {
      "id": "act_1",
      "action": "comment_added",
      "details": {
        "taskTitle": "Update pricing page copy",
        "commentSnippet": "This is a comment for the engagement audit trail"
      },
      "createdAt": "2026-06-25T00:15:35.000Z"
    }
  ]
}
```

---

## 7. Final Test Run (All Features Completed & Passing)
```bash
$ npm run test

> taskboard@0.1.0 test
> vitest run --no-file-parallelism

 RUN  v2.1.8 /Users/shivam/dev/q-taskboard-assessment

 ✓ src/tests/export-api.test.ts (8 tests) 1133ms
 ✓ src/tests/activities-api.test.ts (3 tests) 348ms
 ✓ src/tests/comments-api.test.ts (5 tests) 164ms
 ✓ src/tests/tasks-api.test.ts (3 tests) 91ms
 ✓ src/tests/schemas.test.ts (7 tests) 3ms
 ✓ src/tests/TaskCard.test.tsx (3 tests) 45ms
 ✓ src/tests/auth.test.ts (2 tests) 3ms

 Test Files  7 passed (7)
      Tests  31 passed (31)
   Start at  00:30:13
   Duration  5.32s
```
