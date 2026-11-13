import { router } from 'expo-router';
import { useState } from 'react';

import { PRIORITIES, type Priority, type Uuid } from '@/api/types';
import { Button } from '@/components/Button';
import { ChoiceChips } from '@/components/ChoiceChips';
import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { PRIORITY_LABELS } from '@/constants/tasks';
import { useCategories, useCategoryColors } from '@/features/categories/hooks';
import { SyncStatusBanner } from '@/features/sync/SyncStatusBanner';
import { TaskCard } from '@/features/tasks/components/TaskCard';
import { describeSchedule } from '@/features/tasks/format';
import { useTaskList } from '@/features/tasks/hooks';
import type { TaskStatusFilter } from '@/features/tasks/taskRepository';

const STATUS_OPTIONS: { value: TaskStatusFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
];

const PRIORITY_OPTIONS = [
  { value: null, label: 'Any priority' },
  ...PRIORITIES.map((value) => ({ value, label: PRIORITY_LABELS[value] })),
];

export default function AllTasksScreen() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<TaskStatusFilter>('open');
  const [priority, setPriority] = useState<Priority | null>(null);
  const [categoryId, setCategoryId] = useState<Uuid | null>(null);
  const categories = useCategories().data ?? [];
  const categoryColors = useCategoryColors();
  const { data, isLoading, error, refetch } = useTaskList({ search, status, priority, categoryId });

  const categoryOptions = [
    { value: null, label: 'All categories' },
    ...categories.map((category) => ({ value: category.id, label: category.name })),
  ];

  return (
    <Screen>
      <SyncStatusBanner />
      <TextField
        label="Search"
        placeholder="Title or description"
        value={search}
        onChangeText={setSearch}
        autoCorrect={false}
      />
      <ChoiceChips options={STATUS_OPTIONS} isSelected={(v) => v === status} onPress={setStatus} />
      <ChoiceChips
        options={PRIORITY_OPTIONS}
        isSelected={(v) => v === priority}
        onPress={setPriority}
      />
      {categories.length > 0 ? (
        <ChoiceChips
          options={categoryOptions}
          isSelected={(v) => v === categoryId}
          onPress={setCategoryId}
        />
      ) : null}

      {isLoading ? <LoadingState /> : null}
      {error ? <ErrorMessage error={error} onRetry={() => void refetch()} /> : null}
      {data?.length === 0 ? (
        <EmptyState title="No tasks found" message="Try other filters or add a new task." />
      ) : null}
      {data?.map((task) => (
        <TaskCard
          key={task.id}
          title={task.title}
          subtitle={describeSchedule(task)}
          priority={task.priority}
          difficulty={task.difficulty}
          categoryColor={task.category ? categoryColors.get(task.category) : null}
          badge={task.isCompleted ? { label: 'Done', tone: 'success' } : undefined}
          onPress={() => router.push(`/tasks/${task.id}`)}
        />
      ))}
      <Button label="Add task" onPress={() => router.push('/tasks/new')} />
    </Screen>
  );
}
