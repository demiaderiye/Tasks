import { router, useLocalSearchParams } from 'expo-router';

import { EmptyState, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { useCategories } from '@/features/categories/hooks';
import { TaskForm } from '@/features/tasks/components/TaskForm';
import { useTask, useTaskActions, useToday } from '@/features/tasks/hooks';
import { changedFields, formValuesToDraft, taskToFormValues } from '@/features/tasks/taskDraft';

export default function EditTaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = useToday();
  const { data: task, isLoading } = useTask(id);
  const categories = useCategories().data ?? [];
  const { update } = useTaskActions();

  if (isLoading) return <LoadingState />;
  if (!task) return <EmptyState title="Task not found" />;

  return (
    <Screen>
      <TaskForm
        initialValues={taskToFormValues(task, today)}
        categories={categories}
        scheduleTypeLocked
        submitLabel="Save changes"
        submitting={update.isPending}
        onSubmit={(values) => {
          const changes = changedFields(task, formValuesToDraft(values));
          if (Object.keys(changes).length === 0) {
            router.back();
            return;
          }
          update.mutate({ task, changes }, { onSuccess: () => router.back() });
        }}
      />
    </Screen>
  );
}
