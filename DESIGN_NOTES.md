# Design Notes: Project Activity Audit Log Rollback Strategy

## Rollback Decision
We chose **Approach A: Transactional Consistency** (Atomic Rollbacks) for writing project activities.

## Reasoning
An audit log serves as the single source of truth for the change history and security of the task board. Allowing database updates (such as changing a task status, modifying assignees, or adding comments) to persist when the corresponding activity log write fails would introduce data drift and compromise the reliability of the audit trail. By wrapping both operations in a Prisma `$transaction`, we guarantee that every successful change has a corresponding audit record, and if the log write fails, the entire transaction is rolled back to maintain strict consistency.
