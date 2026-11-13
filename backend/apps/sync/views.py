from drf_spectacular.utils import extend_schema
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.request_user import authenticated_user
from apps.sync.feed import build_change_feed
from apps.sync.operations import SyncContext, process_operations
from apps.sync.serializers import SyncRequestSerializer, SyncResponseSerializer
from apps.tasks.scheduling import extend_windows_for_user


class SyncView(APIView):
    """Push queued offline operations, then pull everything changed since ``cursor``."""

    @extend_schema(request=SyncRequestSerializer, responses=SyncResponseSerializer)
    def post(self, request: Request) -> Response:
        payload = SyncRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        user = authenticated_user(request)
        serializer_context = {"request": request}

        results = process_operations(
            SyncContext(user=user, serializer_context=serializer_context),
            payload.incoming_operations(),
        )
        # POST, so materializing occurrences here is allowed; the feed then includes them.
        extend_windows_for_user(user)
        feed = build_change_feed(user, payload.validated_data["cursor"])

        body = {
            "results": results,
            "changes": {
                "categories": feed.categories,
                "tasks": feed.tasks,
                "occurrences": feed.occurrences,
            },
            "cursor": feed.cursor,
        }
        context = {**serializer_context, "today": feed.today}
        return Response(SyncResponseSerializer(body, context=context).data)
