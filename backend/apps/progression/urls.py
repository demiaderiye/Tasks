from django.urls import path

from apps.progression import views

urlpatterns = [
    path("characters/", views.CharacterCreateView.as_view(), name="character-create"),
    path("characters/catalog/", views.CatalogView.as_view(), name="character-catalog"),
    path("characters/me/", views.MyCharacterView.as_view(), name="character-me"),
    path(
        "characters/me/allocate-attributes/",
        views.AllocateAttributesView.as_view(),
        name="character-allocate-attributes",
    ),
    path("characters/me/rewards/", views.RewardHistoryView.as_view(), name="character-rewards"),
    path("category-skills/", views.CategorySkillsListView.as_view(), name="category-skills"),
    path(
        "category-skills/<uuid:category_id>/",
        views.CategorySkillsDetailView.as_view(),
        name="category-skills-detail",
    ),
]
