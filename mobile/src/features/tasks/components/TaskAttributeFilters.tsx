import { PRIORITIES, type Category, type Priority, type Uuid } from '@/api/types';
import { ChoiceChips } from '@/components/ChoiceChips';
import { PRIORITY_LABELS } from '@/constants/tasks';

const PRIORITY_OPTIONS = [
  { value: null, label: 'Any priority' },
  ...PRIORITIES.map((value) => ({ value, label: PRIORITY_LABELS[value] })),
];

interface TaskAttributeFiltersProps {
  priority: Priority | null;
  categoryId: Uuid | null;
  categories: readonly Category[];
  onPriorityChange: (priority: Priority | null) => void;
  onCategoryChange: (categoryId: Uuid | null) => void;
}

/** Priority and category chips shared by the task lists (All tasks, Upcoming). */
export function TaskAttributeFilters({
  priority,
  categoryId,
  categories,
  onPriorityChange,
  onCategoryChange,
}: TaskAttributeFiltersProps) {
  const categoryOptions = [
    { value: null, label: 'All categories' },
    ...categories.map((category) => ({ value: category.id, label: category.name })),
  ];
  return (
    <>
      <ChoiceChips
        label="Priority"
        options={PRIORITY_OPTIONS}
        isSelected={(value) => value === priority}
        onPress={onPriorityChange}
      />
      {categories.length > 0 ? (
        <ChoiceChips
          label="Category"
          options={categoryOptions}
          isSelected={(value) => value === categoryId}
          onPress={onCategoryChange}
        />
      ) : null}
    </>
  );
}
