from uuid import UUID

from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import generics, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.request_user import authenticated_user
from apps.progression.appearance import APPEARANCE_VERSION
from apps.progression.catalog import ATTRIBUTES, SKILLS
from apps.progression.chests import ChestPurchase, open_chest
from apps.progression.classes import CHARACTER_CLASSES
from apps.progression.config import CURRENT_RULESET_VERSION, get_ruleset
from apps.progression.inventory import equip_item, unequip_item
from apps.progression.items import CHESTS, ITEM_CATEGORIES, ITEM_SETS, ITEMS, RARITIES, SLOTS
from apps.progression.models import Character, ChestOpening, InventoryItem, RewardGrant
from apps.progression.selectors import (
    active_character,
    category_skill_mappings,
    character_sheet,
    chest_history,
    owned_inventory,
    reward_history,
)
from apps.progression.serializers import (
    AppearanceUpdateSerializer,
    AttributeAllocationSerializer,
    CatalogSerializer,
    CategorySkillsSerializer,
    CharacterCreateSerializer,
    CharacterSheetSerializer,
    ChestOpeningSerializer,
    ChestPurchaseResultSerializer,
    ChestPurchaseSerializer,
    InventoryItemSerializer,
    RewardHistorySerializer,
    StreakSummarySerializer,
)
from apps.progression.services import (
    allocate_attribute_points,
    create_character,
    set_category_skills,
    update_appearance,
)
from apps.progression.streaks import streak_summary
from apps.tasks.selectors import owned_categories


def _sheet_response(character: Character, status_code: int = status.HTTP_200_OK) -> Response:
    return Response(CharacterSheetSerializer(character_sheet(character)).data, status_code)


class CatalogView(APIView):
    """Everything the client renders the RPG with: classes (with their starting look),
    attributes, skills, items, chests (with odds), streak milestones and bonus rules.
    Appearance options are the art bundled in the app (validated server-side)."""

    @extend_schema(responses=CatalogSerializer)
    def get(self, request: Request) -> Response:
        ruleset = get_ruleset(CURRENT_RULESET_VERSION)
        # The serializers read the catalog and ruleset dataclasses directly.
        body = {
            "classes": list(CHARACTER_CLASSES.values()),
            "attributes": ATTRIBUTES,
            "skills": SKILLS,
            "default_skill": ruleset.default_skill,
            "proficiency_bonus": ruleset.proficiency_bonus,
            "appearance_version": APPEARANCE_VERSION,
            "rarities": RARITIES,
            "slots": SLOTS,
            "items": ITEMS,
            "item_categories": ITEM_CATEGORIES,
            "item_sets": ITEM_SETS,
            "chests": CHESTS,
            "streak_milestones": {
                "task": ruleset.task_streak_milestones,
                "daily": ruleset.daily_streak_milestones,
            },
            "return_bonus": ruleset.return_bonus,
        }
        return Response(CatalogSerializer(body).data)


class CharacterCreateView(APIView):
    @extend_schema(
        request=CharacterCreateSerializer,
        responses={201: CharacterSheetSerializer, 200: CharacterSheetSerializer},
    )
    def post(self, request: Request) -> Response:
        payload = CharacterCreateSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        user = authenticated_user(request)
        result = create_character(user, payload.to_creation())
        # 200 on a retried creation (same client ID), mirroring task completion.
        code = status.HTTP_201_CREATED if result.created else status.HTTP_200_OK
        return _sheet_response(active_character(user), code)


class MyCharacterView(APIView):
    @extend_schema(responses=CharacterSheetSerializer)
    def get(self, request: Request) -> Response:
        return _sheet_response(active_character(authenticated_user(request)))


class AppearanceView(APIView):
    @extend_schema(request=AppearanceUpdateSerializer, responses=CharacterSheetSerializer)
    def patch(self, request: Request) -> Response:
        payload = AppearanceUpdateSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        user = authenticated_user(request)
        update_appearance(user, payload.validated_data["appearance"])
        return _sheet_response(active_character(user))


class AllocateAttributesView(APIView):
    @extend_schema(request=AttributeAllocationSerializer, responses=CharacterSheetSerializer)
    def post(self, request: Request) -> Response:
        payload = AttributeAllocationSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        user = authenticated_user(request)
        allocate_attribute_points(user, payload.to_allocation())
        return _sheet_response(active_character(user))


class InventoryView(generics.ListAPIView[InventoryItem]):
    """Owned items, equipped first. Definitions come from the catalog by item_key."""

    serializer_class = InventoryItemSerializer
    queryset = InventoryItem.objects.none()  # schema introspection only

    def get_queryset(self) -> QuerySet[InventoryItem]:
        return owned_inventory(active_character(authenticated_user(self.request)))


class EquipView(APIView):
    @extend_schema(request=None, responses=CharacterSheetSerializer)
    def post(self, request: Request, item_id: UUID) -> Response:
        user = authenticated_user(request)
        equip_item(user, item_id)
        return _sheet_response(active_character(user))


class UnequipView(APIView):
    @extend_schema(request=None, responses=CharacterSheetSerializer)
    def post(self, request: Request, item_id: UUID) -> Response:
        user = authenticated_user(request)
        unequip_item(user, item_id)
        return _sheet_response(active_character(user))


class ChestOpeningsView(generics.ListAPIView[ChestOpening]):
    """GET: chest history. POST: buy and open a chest with earned gold."""

    serializer_class = ChestOpeningSerializer
    queryset = ChestOpening.objects.none()  # schema introspection only

    def get_queryset(self) -> QuerySet[ChestOpening]:
        return chest_history(active_character(authenticated_user(self.request)))

    @extend_schema(
        request=ChestPurchaseSerializer,
        responses={201: ChestPurchaseResultSerializer, 200: ChestPurchaseResultSerializer},
    )
    def post(self, request: Request) -> Response:
        payload = ChestPurchaseSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        user = authenticated_user(request)
        result = open_chest(
            user,
            ChestPurchase(
                opening_id=payload.validated_data["opening_id"],
                chest_key=payload.validated_data["chest"],
            ),
        )
        body = {"opening": result.opening, "gold": active_character(user).gold}
        code = status.HTTP_201_CREATED if result.created else status.HTTP_200_OK
        return Response(ChestPurchaseResultSerializer(body).data, code)


class StreaksView(APIView):
    @extend_schema(responses=StreakSummarySerializer)
    def get(self, request: Request) -> Response:
        character = active_character(authenticated_user(request))
        daily, tasks = streak_summary(character, get_ruleset(character.ruleset_version))
        return Response(StreakSummarySerializer({"daily": daily, "tasks": tasks}).data)


class RewardHistoryView(generics.ListAPIView[RewardGrant]):
    """The character's ledger, newest first (grants, reversals, milestones, spending)."""

    serializer_class = RewardHistorySerializer
    queryset = RewardGrant.objects.none()  # schema introspection only

    def get_queryset(self) -> QuerySet[RewardGrant]:
        return reward_history(active_character(authenticated_user(self.request)))


class CategorySkillsListView(APIView):
    @extend_schema(responses=CategorySkillsSerializer(many=True))
    def get(self, request: Request) -> Response:
        user = authenticated_user(request)
        mappings = category_skill_mappings(user)
        # Every owned category is listed so clients can show unmapped ones too.
        body = [
            {"category": category_id, "skills": mappings.get(category_id, [])}
            for category_id in owned_categories(user).values_list("id", flat=True)
        ]
        return Response(CategorySkillsSerializer(body, many=True).data)


class CategorySkillsDetailView(APIView):
    """PUT replaces the whole set of skills a category trains."""

    @extend_schema(request=CategorySkillsSerializer, responses=CategorySkillsSerializer)
    def put(self, request: Request, category_id: UUID) -> Response:
        payload = CategorySkillsSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        skills = set_category_skills(authenticated_user(request), category_id, payload.to_skills())
        return Response(CategorySkillsSerializer({"category": category_id, "skills": skills}).data)
