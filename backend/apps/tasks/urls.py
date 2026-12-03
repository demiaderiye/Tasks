from django.urls import path
from rest_framework.routers import DefaultRouter

from apps.tasks.views import (
    CategoryViewSet,
    OccurrenceViewSet,
    StreaksView,
    TaskViewSet,
    WeeklyCompletionView,
)

router = DefaultRouter()
router.register("categories", CategoryViewSet, basename="category")
router.register("tasks", TaskViewSet, basename="task")
router.register("occurrences", OccurrenceViewSet, basename="occurrence")

urlpatterns = [
    *router.urls,
    path("streaks/", StreaksView.as_view(), name="streaks"),
    path("weekly-completion/", WeeklyCompletionView.as_view(), name="weekly-completion"),
]
