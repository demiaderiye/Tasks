from django.urls import path

from apps.progression import views

urlpatterns = [
    path("characters/", views.CharacterCreateView.as_view(), name="character-create"),
    path("characters/catalog/", views.CatalogView.as_view(), name="character-catalog"),
    path("characters/me/", views.MyCharacterView.as_view(), name="character-me"),
    path("characters/me/appearance/", views.AppearanceView.as_view(), name="character-appearance"),
    path(
        "characters/me/allocate-attributes/",
        views.AllocateAttributesView.as_view(),
        name="character-allocate-attributes",
    ),
    path("characters/me/inventory/", views.InventoryView.as_view(), name="character-inventory"),
    path(
        "characters/me/inventory/<uuid:item_id>/equip/",
        views.EquipView.as_view(),
        name="character-equip",
    ),
    path(
        "characters/me/inventory/<uuid:item_id>/unequip/",
        views.UnequipView.as_view(),
        name="character-unequip",
    ),
    path("characters/me/chests/", views.ChestOpeningsView.as_view(), name="character-chests"),
    path("characters/me/streaks/", views.StreaksView.as_view(), name="character-streaks"),
    path("characters/me/rewards/", views.RewardHistoryView.as_view(), name="character-rewards"),
    path("category-skills/", views.CategorySkillsListView.as_view(), name="category-skills"),
    path(
        "category-skills/<uuid:category_id>/",
        views.CategorySkillsDetailView.as_view(),
        name="category-skills-detail",
    ),
]
