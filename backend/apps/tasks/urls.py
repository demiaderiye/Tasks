from rest_framework.routers import DefaultRouter

from apps.tasks.views import CategoryViewSet, OccurrenceViewSet, TaskViewSet

router = DefaultRouter()
router.register("categories", CategoryViewSet, basename="category")
router.register("tasks", TaskViewSet, basename="task")
router.register("occurrences", OccurrenceViewSet, basename="occurrence")

urlpatterns = router.urls
