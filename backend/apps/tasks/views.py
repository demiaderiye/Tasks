from typing import Any
from uuid import UUID

from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.serializers import BaseSerializer

from apps.accounts.request_user import authenticated_user
from apps.core.pagination import StandardPagination
from apps.tasks.completion import CompletionRequest, complete_occurrence, reopen_occurrence
from apps.tasks.filters import TaskFilter
from apps.tasks.models import Task, TaskCategory, TaskOccurrence
from apps.tasks.scheduling import user_today
from apps.tasks.selectors import (
    occurrence_facts,
    occurrences_with_state,
    owned_categories,
    task_completion_history,
    tasks_with_completion_flag,
    today_occurrences,
)
from apps.tasks.serializers import (
    CategorySerializer,
    CompleteOccurrenceSerializer,
    CompletionResponseSerializer,
    CompletionSerializer,
    OccurrenceSerializer,
    ReopenResponseSerializer,
    TaskSerializer,
    TodaySerializer,
)
from apps.tasks.services import create_task, delete_category, set_task_archived, update_task

UUID_PATTERN = "[0-9a-fA-F-]{36}"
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
            authenticated_user(request), serializer.to_task_input(), serializer.client_identifiers()
        )
        return Response(self.get_serializer(task).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        task = self.get_object()
        serializer = TaskSerializer(
            task, data=request.data, partial=True, context=self.get_serializer_context()
        )
        serializer.is_valid(raise_exception=True)
        task = update_task(task, serializer.to_task_input())
        return Response(self.get_serializer(task).data)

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


class OccurrenceViewSet(mixins.RetrieveModelMixin, viewsets.GenericViewSet[TaskOccurrence]):
    queryset = TaskOccurrence.objects.none()
    serializer_class = OccurrenceSerializer
    lookup_value_regex = UUID_PATTERN

    def get_queryset(self) -> QuerySet[TaskOccurrence]:
        return occurrences_with_state(authenticated_user(self.request))

    def get_serializer_context(self) -> dict[str, Any]:
        context = dict(super().get_serializer_context())
        if self.request is not None:
            context["today"] = user_today(authenticated_user(self.request))
        return context

    @extend_schema(responses=TodaySerializer)
    @action(detail=False, methods=["get"])
    def today(self, request: Request) -> Response:
        context = self.get_serializer_context()
        due_today, overdue = today_occurrences(authenticated_user(request), context["today"])
        body = {
            "date": context["today"],
            "due_today": due_today,
            "overdue": overdue,
            "summary": {
                "scheduled": len(due_today),
                "completed": sum(occurrence_facts(o).is_completed for o in due_today),
                "overdue": len(overdue),
            },
        }
        return Response(TodaySerializer(body, context=context).data)

    @extend_schema(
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
                occurrence_id=UUID(pk), completed_at=payload.validated_data.get("completed_at")
            ),
        )
        body = {"completion": result.completion, "occurrence": result.occurrence}
        return Response(
            CompletionResponseSerializer(body, context=self.get_serializer_context()).data,
            # 200 on a retry signals "already done" without creating anything new.
            status=status.HTTP_201_CREATED if result.created else status.HTTP_200_OK,
        )

    @extend_schema(request=None, responses=ReopenResponseSerializer)
    @action(detail=True, methods=["post"])
    def reopen(self, request: Request, pk: str) -> Response:
        result = reopen_occurrence(authenticated_user(request), UUID(pk))
        body = {"occurrence": result.occurrence}
        return Response(ReopenResponseSerializer(body, context=self.get_serializer_context()).data)
