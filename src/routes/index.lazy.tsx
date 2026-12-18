import { createLazyFileRoute } from "@tanstack/react-router";
import { useShallow } from "zustand/react/shallow";
import { useTimerStore } from "@/stores/timerStore";
import { TimerCountdown } from "@/components/timer/TimerCountdown";
import { TimerControls } from "@/components/timer/TimerControls";
import { BreakTimerPanel } from "@/components/timer/BreakTimerPanel";
import { TaskSelector } from "@/components/timer/TaskSelector";
import { LazyTaskForm } from "@/components/tasks/LazyTaskForm";
import { Dialog } from "@/components/ui/Dialog";
import { TimerSettings } from "@/components/timer/TimerSettings";
import { useAllTasks, useCreateTask, useUpdateTask } from "@/hooks/useTasks";
import { useState } from "react";

export function IndexPage() {
  const { status, mode, activeTaskId, setActiveTask } = useTimerStore(
    useShallow((s) => ({
      status: s.status,
      mode: s.mode,
      activeTaskId: s.activeTaskId,
      setActiveTask: s.setActiveTask,
    })),
  );
  const { data: tasks } = useAllTasks();
  const { mutateAsync: createTask } = useCreateTask();
  const { mutateAsync: updateTask } = useUpdateTask();
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const handleToggleComplete = async (task: { id: string; status: string }) => {
    await updateTask({
      id: task.id,
      data: {
        status: task.status === "completed" ? "pending" : "completed",
        completedAt: task.status === "completed" ? undefined : Date.now(),
      },
    });
  };

  return (
    <div className="flex flex-col items-center justify-center space-y-8 sm:space-y-12 py-6 sm:py-10 animate-in fade-in duration-700">
      <TimerCountdown />

      {status === "idle" && mode !== "focus" && (
        <BreakTimerPanel mode={mode} />
      )}
      <TimerControls />
      <TimerSettings />

      <TaskSelector
        tasks={tasks}
        activeTaskId={activeTaskId}
        setActiveTask={setActiveTask}
        onToggleComplete={(task) => {
          void handleToggleComplete(task);
        }}
        onCreateTask={() => {
          setIsCreateOpen(true);
        }}
      />

      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <LazyTaskForm
          title="Add Task"
          onSubmit={async (data) => {
            const task = await createTask(data);
            setIsCreateOpen(false);
            return task;
          }}
          onCancel={() => {
            setIsCreateOpen(false);
          }}
        />
      </Dialog>
    </div>
  );
}

export const Route = createLazyFileRoute("/")({
  component: IndexPage,
});
