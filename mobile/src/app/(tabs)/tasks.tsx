import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { ChoiceChips } from '@/components/ChoiceChips';
import { FilterSheet } from '@/components/FilterSheet';
import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { useCategories, useCategoryColors } from '@/features/categories/hooks';
import { SyncStatusBanner } from '@/features/sync/SyncStatusBanner';
import { TaskAttributeFilters } from '@/features/tasks/components/TaskAttributeFilters';
import { TaskCard } from '@/features/tasks/components/TaskCard';
import { describeSchedule } from '@/features/tasks/format';
import { useTaskList } from '@/features/tasks/hooks';
import type { TaskListFilters, TaskStatusFilter } from '@/features/tasks/taskRepository';
import { countActiveFilters } from '@/lib/filters';

const STATUS_OPTIONS: { value: TaskStatusFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
];

type SheetFilters = Omit<TaskListFilters, 'search'>;

const DEFAULT_FILTERS: SheetFilters = { status: 'open', priority: null, categoryId: null };

export default function AllTasksScreen() {
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<SheetFilters>(DEFAULT_FILTERS);
  const categories = useCategories().data ?? [];
  const categoryColors = useCategoryColors();
  const { data, isLoading, error, refetch } = useTaskList({ search, ...filters });
  const changeFilters = (changes: Partial<SheetFilters>) =>
    setFilters((current) => ({ ...current, ...changes }));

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
      <View style={styles.filterRow}>
        <FilterSheet
          activeCount={countActiveFilters(filters, DEFAULT_FILTERS)}
          onReset={() => setFilters(DEFAULT_FILTERS)}
        >
          <ChoiceChips
            label="Status"
            options={STATUS_OPTIONS}
            isSelected={(value) => value === filters.status}
            onPress={(status) => changeFilters({ status })}
          />
          <TaskAttributeFilters
            priority={filters.priority}
            categoryId={filters.categoryId}
            categories={categories}
            onPriorityChange={(priority) => changeFilters({ priority })}
            onCategoryChange={(categoryId) => changeFilters({ categoryId })}
          />
        </FilterSheet>
      </View>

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

const styles = StyleSheet.create({
  // Keeps the Filters button as wide as its content.
  filterRow: { flexDirection: 'row' },
});
