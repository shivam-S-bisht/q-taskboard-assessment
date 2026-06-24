"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getToken } from "@/lib/api-client";
import { Header } from "@/components/Header";
import { StatusColumn } from "@/components/StatusColumn";
import { TaskDetail } from "@/components/TaskDetail";
import type { ApiProjectDetail, ApiTask, TaskStatus } from "@/types";
import { STATUS_ORDER } from "@/types";

type PageProps = { params: Promise<{ id: string }> };

function getUserIdFromToken(): string | null {
  const token = getToken();
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    return payload.userId || null;
  } catch (e) {
    return null;
  }
}

export default function ProjectPage({ params }: PageProps) {
  const router = useRouter();
  const { id } = use(params);
  const queryClient = useQueryClient();

  const [activeTask, setActiveTask] = useState<ApiTask | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newColumn, setNewColumn] = useState<TaskStatus>("todo");
  const [error, setError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<{
    exported: number;
    failed: number;
    errors: Array<{ title: string; error: string }>;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (!getToken()) router.replace("/login");
  }, [router]);

  const { data, isLoading, error: queryError } = useQuery({
    queryKey: ["project", id],
    queryFn: () => apiFetch<{ project: ApiProjectDetail }>(`/api/projects/${id}`),
  });

  const { data: activityData } = useQuery({
    queryKey: ["project-activities", id],
    queryFn: () => apiFetch<{ activities: any[] }>(`/api/projects/${id}/activities`),
  });

  const activities = activityData?.activities ?? [];

  const createTask = useMutation({
    mutationFn: (input: { title: string; status: TaskStatus }) =>
      apiFetch<{ task: ApiTask }>(`/api/projects/${id}/tasks`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      setNewTitle("");
      queryClient.invalidateQueries({ queryKey: ["project", id] });
      queryClient.invalidateQueries({ queryKey: ["project-activities", id] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : "create failed"),
  });

  const exportMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ exported: number; failed: number; errors: any[] }>(
        `/api/projects/${id}/export`,
        { method: "POST" }
      ),
    onSuccess: (res) => {
      setExportResult(res);
      setExportError(null);
      setTimeout(() => setExportResult(null), 10000);
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "";
      if (
        msg.includes("unreachable") ||
        msg.includes("not set") ||
        msg.includes("credential") ||
        msg.includes("config") ||
        msg.includes("env") ||
        msg.includes("failed to fetch")
      ) {
        setExportError("Server error: Airtable API is unreachable or environment variables are not set. Please try again after some time.");
      } else {
        setExportError(err instanceof Error ? err.message : "Server error. Please try again after some time.");
      }
      setExportResult(null);
    },
  });

  const project = data?.project;
  const tasksByStatus: Record<TaskStatus, ApiTask[]> = {
    todo: [],
    in_progress: [],
    review: [],
    done: [],
  };
  if (project) {
    for (const t of project.tasks) {
      tasksByStatus[t.status].push(t);
    }
  }

  const currentUserId = getUserIdFromToken();
  const userMembership = project?.memberships.find((m) => m.user.id === currentUserId);
  const canExport = userMembership?.role === "admin" || userMembership?.role === "member";

  return (
    <div className="min-h-screen">
      <Header />

      <main className="max-w-7xl mx-auto px-6 py-8">
        <Link
          href="/dashboard"
          className="text-sm text-muted hover:text-white"
        >
          ← all projects
        </Link>

        {isLoading && <p className="text-muted text-sm mt-6">loading…</p>}
        {queryError && (
          <p className="text-sm text-red-400 mt-6">
            {queryError instanceof Error ? queryError.message : "failed to load"}
          </p>
        )}

        {project && (
          <>
            <div className="flex items-start justify-between mt-4 mb-8">
              <div>
                <h1 className="text-2xl font-semibold">{project.name}</h1>
                {project.description && (
                  <p className="text-sm text-muted mt-1 max-w-2xl">
                    {project.description}
                  </p>
                )}
                <p className="text-xs text-muted mt-2">
                  owner: {project.owner.name} · {project.memberships.length} members
                </p>
              </div>
              {canExport && (
                <button
                  onClick={() => exportMutation.mutate()}
                  disabled={exportMutation.isPending}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium rounded-md px-4 py-2 disabled:opacity-50 transition-colors flex items-center gap-2"
                >
                  {exportMutation.isPending ? "exporting..." : "export to Airtable"}
                </button>
              )}
            </div>

            {exportResult && (
              <div className="bg-emerald-950/40 border border-emerald-800 text-emerald-300 px-4 py-3 rounded-lg mb-6 text-sm">
                <p className="font-semibold">Export completed!</p>
                <p>
                  Successfully exported: {exportResult.exported} tasks.
                  {exportResult.failed > 0 && ` Failed: ${exportResult.failed}.`}
                </p>
                {exportResult.errors.length > 0 && (
                  <ul className="list-disc pl-5 mt-2 space-y-1 text-xs text-red-300">
                    {exportResult.errors.map((e, idx) => (
                      <li key={idx}>
                        <strong>{e.title}</strong>: {e.error}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {exportError && (
              <div className="bg-red-950/40 border border-red-800 text-red-300 px-4 py-3 rounded-lg mb-6 text-sm">
                <p className="font-semibold">Export failed</p>
                <p>{exportError}</p>
              </div>
            )}

            <section className="bg-surface border border-border rounded-lg p-4 mb-6">
              <h2 className="text-sm font-medium mb-3">add a task</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newTitle.trim()) return;
                  setError(null);
                  createTask.mutate({ title: newTitle.trim(), status: newColumn });
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="task title"
                  className="flex-1 rounded-md bg-bg border border-border px-3 py-2 text-sm focus:border-accent focus:outline-none"
                />
                <select
                  value={newColumn}
                  onChange={(e) => setNewColumn(e.target.value as TaskStatus)}
                  className="rounded-md bg-bg border border-border px-3 py-2 text-sm focus:border-accent focus:outline-none"
                >
                  {STATUS_ORDER.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={createTask.isPending}
                  className="bg-accent hover:bg-indigo-500 text-white text-sm font-medium rounded-md px-4 disabled:opacity-50"
                >
                  add
                </button>
              </form>
              {error && (
                <p className="text-sm text-red-400 mt-2" role="alert">
                  {error}
                </p>
              )}
            </section>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {STATUS_ORDER.map((s) => (
                <StatusColumn
                  key={s}
                  status={s}
                  tasks={tasksByStatus[s]}
                  onTaskClick={setActiveTask}
                />
              ))}
            </div>

            <section className="mt-10">
              <h2 className="text-sm font-medium mb-3">members</h2>
              <ul className="bg-surface border border-border rounded-lg divide-y divide-border">
                {project.memberships.map((m) => (
                  <li
                    key={m.id}
                    className="px-4 py-3 flex items-center justify-between text-sm"
                  >
                    <span>{m.user.name}</span>
                    <span className="text-xs text-muted">
                      {m.user.email} · {m.role}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="mt-10">
              <h2 className="text-sm font-medium mb-3">recent activity</h2>
              <ul className="bg-surface border border-border rounded-lg divide-y divide-border">
                {activities.length === 0 ? (
                  <li className="px-4 py-3 text-sm text-muted italic">no recent activity</li>
                ) : (
                  activities.map((a: any) => (
                    <li
                      key={a.id}
                      className="px-4 py-3 flex items-start justify-between gap-4 text-sm"
                    >
                      <span className="text-muted-foreground flex-1">
                        {(() => {
                          const userName = a.user.name;
                          const taskTitle = a.details.taskTitle;
                          switch (a.action) {
                            case "task_created":
                              return (
                                <span>
                                  <strong>{userName}</strong> created task <strong>"{taskTitle}"</strong>
                                </span>
                              );
                            case "status_changed":
                              return (
                                <span>
                                  <strong>{userName}</strong> changed status of <strong>"{taskTitle}"</strong> from <em>{a.details.oldStatus}</em> to <strong>{a.details.newStatus}</strong>
                                </span>
                              );
                            case "assignee_changed":
                              const newAssignee = a.details.newAssigneeName;
                              if (newAssignee) {
                                return (
                                  <span>
                                    <strong>{userName}</strong> assigned <strong>"{taskTitle}"</strong> to <strong>{newAssignee}</strong>
                                  </span>
                                );
                              } else {
                                return (
                                  <span>
                                    <strong>{userName}</strong> unassigned <strong>"{taskTitle}"</strong>
                                  </span>
                                );
                              }
                            case "comment_added":
                              return (
                                <span>
                                  <strong>{userName}</strong> commented on <strong>"{taskTitle}"</strong>: <em>"{a.details.commentSnippet}"</em>
                                </span>
                              );
                            default:
                              return <span>Unknown action</span>;
                          }
                        })()}
                      </span>
                      <span className="text-xs text-muted shrink-0 mt-0.5">
                        {new Date(a.createdAt).toLocaleString()}
                      </span>
                    </li>
                  ))
                )}
              </ul>
            </section>
          </>
        )}
      </main>

      {activeTask && project && (
        <TaskDetail
          task={activeTask}
          projectId={id}
          members={project.memberships}
          onClose={() => setActiveTask(null)}
        />
      )}
    </div>
  );
}
