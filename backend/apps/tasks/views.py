from typing import Any

from django.db.models import QuerySet
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.serializers import BaseSerializer
from rest_framework.views import APIView

from apps.accounts.request_user import authenticated_user
from apps.core.pagination import StandardPagination
from apps.tasks.completion import CompletionRequest, complete_occurrence, reopen_occurrence
from apps.tasks.filters import TaskFilter
from apps.tasks.models import Task, TaskCategory
from apps.tasks.occurrences import OccurrenceKey, VirtualOccurrence, occurrence_for_key
from apps.tasks.scheduling import user_today
from apps.tasks.selectors import (
    owned_categories,
    owned_tasks,
    task_completion_history,
    tasks_with_completion_flag,
    today_occurrences,
    upcoming_occurrences,
)
from apps.tasks.serializers import (
    CategorySerializer,
    CompleteOccurrenceSerializer,
    CompletionResponseSerializer,
    CompletionSerializer,
    OccurrenceSerializer,
    OccurrenceWithTaskSerializer,
    ReopenResponseSerializer,
    StreakSummarySerializer,
    TaskSerializer,
    TodaySerializer,
    UpcomingQuerySerializer,
    WeeklyCompletionQuerySerializer,
    WeeklyCompletionSerializer,
)
from apps.tasks.services import create_task, delete_category, set_task_archived, update_task
from apps.tasks.streaks import streak_summary
from apps.tasks.weekly_completion import weekly_completion

UUID_PATTERN = "[0-9a-fA-F-]{36}"
OCCURRENCE_ID_PARAMETER = OpenApiParameter(
    "id",
    str,
    OpenApiParameter.PATH,
    description="Stable occurrence key: '<task id>:<YYYY-MM-DD>' or '<task id>:undated:<n>'.",
)
# PUT is omitted everywhere: PATCH is the single update path, which keeps offline
# merge semantics (partial updates) consistent between REST and sync.
WRITE_METHODS = ("get", "post", "patch", "delete", "head", "options")


class CategoryViewSet(viewsets.ModelViewSet[TaskCategory]):
    # Class-level querysets exist only for schema introspection; get_queryset scopes
    # every real request to the authenticated user.
    queryset = TaskCategory.objects.none()
    serializer_class = CategorySerializer
    lookup_value_regex = UUID_PATTERN
    http_method_names = WRITE_METHODS

    def get_queryset(self) -> QuerySet[TaskCategory]:
        return owned_categories(authenticated_user(self.request))

    def perform_create(self, serializer: BaseSerializer[TaskCategory]) -> None:
        serializer.save(user=authenticated_user(self.request))

    def perform_destroy(self, instance: TaskCategory) -> None:
        delete_category(instance)


class TaskViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet[Task],
):
    """Tasks are archived rather than deleted so completion history is preserved."""

    queryset = Task.objects.none()
    serializer_class = TaskSerializer
    filterset_class = TaskFilter
    lookup_value_regex = UUID_PATTERN

    def get_queryset(self) -> QuerySet[Task]:
        return tasks_with_completion_flag(authenticated_user(self.request))

    def filter_queryset(self, queryset: QuerySet[Task, Any]) -> QuerySet[Task, Any]:
        # List filters (incl. "active only" by default) must not hide archived tasks
        # from detail routes such as unarchive or history.
        if self.action != "list":
            return queryset
        return super().filter_queryset(queryset)

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        serializer = TaskSerializer(data=request.data, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        task = create_task(
            authenticated_user(request),
            serializer.to_task_input(),
            task_id=serializer.validated_data.get("id"),
        )
        return Response(
            self.get_serializer(self._reload(task)).data, status=status.HTTP_201_CREATED
        )

    def partial_update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        task = self.get_object()
        serializer = TaskSerializer(
            task, data=request.data, partial=True, context=self.get_serializer_context()
        )
        serializer.is_valid(raise_exception=True)
        task = update_task(task, serializer.to_task_input())
        return Response(self.get_serializer(self._reload(task)).data)

    def _reload(self, task: Task) -> Task:
        # Fresh copy with prefetched schedule versions (a revision may have added one).
        return self.get_queryset().get(pk=task.pk)

    @extend_schema(request=None, responses=TaskSerializer)
    @action(detail=True, methods=["post"])
    def archive(self, request: Request, pk: str) -> Response:
        task = set_task_archived(self.get_object(), archived=True)
        return Response(self.get_serializer(task).data)

    @extend_schema(request=None, responses=TaskSerializer)
    @action(detail=True, methods=["post"])
    def unarchive(self, request: Request, pk: str) -> Response:
        task = set_task_archived(self.get_object(), archived=False)
        return Response(self.get_serializer(task).data)

    @extend_schema(responses=CompletionSerializer(many=True))
    @action(detail=True, methods=["get"])
    def history(self, request: Request, pk: str) -> Response:
        paginator = StandardPagination()
        completions = task_completion_history(self.get_object())
        page = paginator.paginate_queryset(completions, request, view=self) or []
        return paginator.get_paginated_response(CompletionSerializer(page, many=True).data)


class OccurrenceViewSet(viewsets.ViewSet):
    """Occurrences are virtual (computed from schedule versions), so there is no
    queryset: each request expands the relevant timeline and merges completions."""

    # No lookup_value_regex: the router's default pattern lets every ID reach
    # OccurrenceKey.parse, the single validator, so a malformed one (e.g. a bare
    # pre-virtual occurrence UUID) gets a 400 invalid_occurrence_key envelope, not a 404.
    # Declared (a plain ViewSet has none) so the schema shows Upcoming as paginated.
    pagination_class = StandardPagination

    def _context(self, request: Request) -> dict[str, Any]:
        return {"request": request, "today": user_today(authenticated_user(request))}

    def _occurrence(self, request: Request, raw_id: str) -> VirtualOccurrence:
        user = authenticated_user(request)
        key = OccurrenceKey.parse(raw_id)
        task = owned_tasks(user).filter(pk=key.task_id).first()
        occurrence = None if task is None else occurrence_for_key(task, key, user_today(user))
        if occurrence is None:
            raise NotFound("Occurrence not found.")
        return occurrence

    @extend_schema(parameters=[OCCURRENCE_ID_PARAMETER], responses=OccurrenceSerializer)
    def retrieve(self, request: Request, pk: str) -> Response:
        occurrence = self._occurrence(request, pk)
        return Response(OccurrenceSerializer(occurrence, context=self._context(request)).data)

    @extend_schema(responses=TodaySerializer)
    @action(detail=False, methods=["get"])
    def today(self, request: Request) -> Response:
        context = self._context(request)
        due_today, overdue = today_occurrences(authenticated_user(request), context["today"])
        body = {
            "date": context["today"],
            "due_today": due_today,
            "overdue": overdue,
            "summary": {
                "scheduled": len(due_today),
                "completed": sum(o.completion is not None for o in due_today),
                "overdue": len(overdue),
            },
        }
        return Response(TodaySerializer(body, context=context).data)

    @extend_schema(
        parameters=[UpcomingQuerySerializer], responses=OccurrenceWithTaskSerializer(many=True)
    )
    @action(detail=False, methods=["get"])
    def upcoming(self, request: Request) -> Response:
        context = self._context(request)
        params = UpcomingQuerySerializer(data=request.query_params, context=context)
        params.is_valid(raise_exception=True)
        occurrences = upcoming_occurrences(
            authenticated_user(request), params.to_query(), context["today"]
        )
        paginator = self.pagination_class()
        page = paginator.paginate_queryset(occurrences, request, view=self) or []
        # ListSerializer is what many=True builds; spelled out because the stubs type a
        # serializer's instance as a single object.
        listed = serializers.ListSerializer(
            page, child=OccurrenceWithTaskSerializer(), context=context
        )
        return paginator.get_paginated_response(listed.data)

    @extend_schema(
        parameters=[OCCURRENCE_ID_PARAMETER],
        request=CompleteOccurrenceSerializer,
        responses={200: CompletionResponseSerializer, 201: CompletionResponseSerializer},
    )
    @action(detail=True, methods=["post"])
    def complete(self, request: Request, pk: str) -> Response:
        payload = CompleteOccurrenceSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        result = complete_occurrence(
            authenticated_user(request),
            CompletionRequest(
                occurrence=pk, completed_at=payload.validated_data.get("completed_at")
            ),
        )
        body = {"completion": result.completion, "occurrence": result.occurrence}
        return Response(
            CompletionResponseSerializer(body, context=self._context(request)).data,
            # 200 on a retry signals "already done" without creating anything new.
            status=status.HTTP_201_CREATED if result.created else status.HTTP_200_OK,
        )

    @extend_schema(
        parameters=[OCCURRENCE_ID_PARAMETER], request=None, responses=ReopenResponseSerializer
    )
    @action(detail=True, methods=["post"])
    def reopen(self, request: Request, pk: str) -> Response:
        result = reopen_occurrence(authenticated_user(request), pk)
        body = {"occurrence": result.occurrence}
        return Response(ReopenResponseSerializer(body, context=self._context(request)).data)


class StreaksView(APIView):
    """The daily streak and each active recurring task's streak (computed on read)."""

    @extend_schema(responses=StreakSummarySerializer)
    def get(self, request: Request) -> Response:
        summary = streak_summary(authenticated_user(request))
        return Response(StreakSummarySerializer(summary).data)


class WeeklyCompletionView(APIView):
    """Share of a week's scheduled occurrences completed (computed on read; rules in
    apps/tasks/weekly_completion.py)."""

    @extend_schema(
        parameters=[WeeklyCompletionQuerySerializer], responses=WeeklyCompletionSerializer
    )
    def get(self, request: Request) -> Response:
        user = authenticated_user(request)
        params = WeeklyCompletionQuerySerializer(
            data=request.query_params, context={"today": user_today(user)}
        )
        params.is_valid(raise_exception=True)
        summary = weekly_completion(user, params.validated_data.get("week_of"))
        return Response(WeeklyCompletionSerializer(summary).data)
