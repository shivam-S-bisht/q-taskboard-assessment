import Airtable from "airtable";
import { airtable as mockAirtable } from "./airtable-mock";

export type ExportTaskInput = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  position: number;
  createdAt: Date;
  updatedAt: Date;
  assignee?: {
    name: string;
    email: string;
  } | null;
};

export type ExportResultSummary = {
  success: boolean;
  exported: number;
  failed: number;
  errors: Array<{
    taskId: string;
    title: string;
    error: string;
  }>;
};

/**
 * Executes an async operation with retries for transient errors.
 */
export async function runWithRetry<T>(
  fn: () => Promise<T>,
  retries = 3,
  delay = 1000
): Promise<T> {
  try {
    return await fn();
  } catch (error: any) {
    const statusCode = error.statusCode || error.status;
    const isTransient =
      statusCode === 429 ||
      (statusCode >= 500 && statusCode < 600) ||
      error.message?.includes("fetch failed") ||
      error.name === "TypeError" ||
      error.code === "ECONNRESET" ||
      error.code === "ETIMEDOUT" ||
      error.message?.includes("Simulated rate-limit") ||
      error.message?.includes("Simulated server-error") ||
      error.message?.includes("Simulated network");

    if (isTransient && retries > 0) {
      const waitTime = statusCode === 429 ? delay * 2 : delay;
      await new Promise((resolve) => setTimeout(resolve, waitTime));
      return runWithRetry(fn, retries - 1, waitTime * 2);
    }
    throw error;
  }
}

/**
 * Exports all tasks for a project to Airtable.
 * Uses real Airtable client if credentials are configured and not running in test mode.
 * Otherwise, falls back to the in-memory mock client.
 */
export async function exportTasksToAirtable(
  tasks: ExportTaskInput[]
): Promise<ExportResultSummary> {
  const apiKey = process.env.AIRTABLE_API_KEY;
  const baseId = process.env.AIRTABLE_BASE_ID;
  const tableName = process.env.AIRTABLE_TABLE_NAME || "Tasks";
  const isTest = process.env.NODE_ENV === "test";

  const useMock = isTest || !apiKey || !baseId;

  let realTable: any = null;
  if (!useMock && apiKey && baseId) {
    const base = new Airtable({ apiKey }).base(baseId);
    realTable = base(tableName);
  }

  const errors: Array<{ taskId: string; title: string; error: string }> = [];
  let exportedCount = 0;
  let failedCount = 0;

  // Process task-by-task to avoid failing the whole export if a single record fails
  for (const task of tasks) {
    try {
      const fields = {
        TaskId: task.id,
        Title: task.title,
        Description: task.description || "",
        Status: task.status,
        Assignee: task.assignee?.name || "",
        Position: task.position,
        CreatedAt: task.createdAt.toISOString(),
        UpdatedAt: task.updatedAt.toISOString(),
      };

      if (realTable) {
        // Real Airtable integration
        await runWithRetry(async () => {
          // Check if record already exists using TaskId field
          const existingRecords = await realTable
            .select({
              filterByFormula: `{TaskId} = '${task.id}'`,
              maxRecords: 1,
            })
            .firstPage();

          if (existingRecords && existingRecords.length > 0) {
            // Update existing record
            const recordId = existingRecords[0].id;
            await realTable.update(recordId, fields);
          } else {
            // Create new record
            await realTable.create(fields);
          }
        });
      } else {
        // Mock Airtable integration
        await runWithRetry(async () => {
          await mockAirtable.create({
            id: task.id,
            fields,
          });
        });
      }

      exportedCount++;
    } catch (error: any) {
      failedCount++;
      errors.push({
        taskId: task.id,
        title: task.title,
        error: error.message || String(error),
      });
    }
  }

  return {
    success: errors.length === 0,
    exported: exportedCount,
    failed: failedCount,
    errors,
  };
}
