import { router } from 'expo-router';

import { Screen } from '@/components/Screen';
import { useCategories } from '@/features/categories/hooks';
import { TaskForm } from '@/features/tasks/components/TaskForm';
import { useTaskActions, useToday } from '@/features/tasks/hooks';
import { defaultFormValues, formValuesToDraft } from '@/features/tasks/taskDraft';

export default function NewTaskScreen() {
  const today = useToday();
  const categories = useCategories().data ?? [];
  const { create } = useTaskActions();

  return (
    <Screen>
      <TaskForm
        initialValues={defaultFormValues(today)}
        categories={categories}
        scheduleTypeLocked={false}
        submitLabel="Create task"
        submitting={create.isPending}
        onSubmit={(values) =>
          create.mutate(formValuesToDraft(values), { onSuccess: () => router.back() })
        }
      />
    </Screen>
  );
}
