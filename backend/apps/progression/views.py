from uuid import UUID

from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import generics, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.request_user import authenticated_user
from apps.progression.config import (
    ATTRIBUTES,
    CHARACTER_CLASSES,
    CURRENT_RULESET_VERSION,
    SKILLS,
    get_ruleset,
)
from apps.progression.models import Character, RewardGrant
from apps.progression.selectors import (
    active_character,
    category_skill_mappings,
    character_sheet,
    reward_history,
)
from apps.progression.serializers import (
    AttributeAllocationSerializer,
    CatalogSerializer,
    CategorySkillsSerializer,
    CharacterCreateSerializer,
    CharacterSheetSerializer,
    RewardHistorySerializer,
)
from apps.progression.services import (
    allocate_attribute_points,
    create_character,
    set_category_skills,
)
from apps.tasks.selectors import owned_categories


def _sheet_response(character: Character, status_code: int = status.HTTP_200_OK) -> Response:
    return Response(CharacterSheetSerializer(character_sheet(character)).data, status_code)


class CatalogView(APIView):
    """Classes, attributes and skills available when creating and developing a character."""

    @extend_schema(responses=CatalogSerializer)
    def get(self, request: Request) -> Response:
        # The serializers read the config dataclasses directly.
        body = {
            "classes": list(CHARACTER_CLASSES.values()),
            "attributes": ATTRIBUTES,
            "skills": SKILLS,
            "default_skill": get_ruleset(CURRENT_RULESET_VERSION).default_skill,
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


class AllocateAttributesView(APIView):
    @extend_schema(request=AttributeAllocationSerializer, responses=CharacterSheetSerializer)
    def post(self, request: Request) -> Response:
        payload = AttributeAllocationSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        user = authenticated_user(request)
        allocate_attribute_points(user, payload.to_allocation())
        return _sheet_response(active_character(user))


class RewardHistoryView(generics.ListAPIView[RewardGrant]):
    """The character's reward ledger, newest first (grants and reversals)."""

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
