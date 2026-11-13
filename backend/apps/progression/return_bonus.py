"""Welcome-back bonus: extra gold on the first few task completions after a break.

Eligibility is decided by the server from completion times (``completed_at``, already
validated: never in the future, at most MAX_COMPLETION_BACKDATE old), not from app
opens. A completion made offline and synced later is judged by when it was done, so
someone who kept completing tasks offline is not "returning". The bonus is flat (a
longer absence never earns more), capped, has a cooldown, multiplies gold only, and is
bound to the completion that triggered it (unique), so retries cannot grant it twice.
Reversing a rewarded completion takes its bonus gold back but does not refund the use.
"""

from django.utils import timezone

from apps.progression.config import ProgressionRuleset, ReturnBonusRules
from apps.progression.models import Character, ReturnBonus
from apps.progression.rewards import bonus_gold
from apps.tasks.events import TaskCompletedEvent
from apps.tasks.models import TaskCompletion


def claim_bonus_gold(
    character: Character, event: TaskCompletedEvent, base_gold: int, ruleset: ProgressionRuleset
) -> tuple[int, ReturnBonus | None]:
    """Extra gold for this completion and the bonus it came from. Caller holds the
    character lock, which serializes use counting."""
    bonus = active_return_bonus(character) or _start_bonus(character, event, ruleset.return_bonus)
    if bonus is None:
        return 0, None
    extra = bonus_gold(base_gold, bonus.multiplier, bonus.max_bonus_gold - bonus.bonus_gold_awarded)
    bonus.completions_used += 1
    bonus.bonus_gold_awarded += extra
    bonus.save(update_fields=["completions_used", "bonus_gold_awarded"])
    return extra, bonus


def active_return_bonus(character: Character) -> ReturnBonus | None:
    candidate = character.return_bonuses.order_by("-granted_at").first()
    if candidate is None or candidate.expires_at <= timezone.now():
        return None
    return candidate if candidate.completions_used < candidate.completions_total else None


def _start_bonus(
    character: Character, event: TaskCompletedEvent, rules: ReturnBonusRules
) -> ReturnBonus | None:
    previous = (
        TaskCompletion.objects.filter(
            task__user_id=event.user_id, completed_at__lt=event.completed_at
        )
        .exclude(pk=event.completion_id)
        .order_by("-completed_at")
        .values_list("completed_at", flat=True)
        .first()
    )
    # A first-ever completion is a start, not a return.
    if previous is None or event.completed_at - previous < rules.inactivity:
        return None
    last = character.return_bonuses.order_by("-granted_at").first()
    now = timezone.now()
    if last is not None and now - last.granted_at < rules.cooldown:
        return None
    return ReturnBonus.objects.create(
        character=character,
        triggered_by_id=event.completion_id,
        granted_at=now,
        expires_at=now + rules.duration,
        multiplier_numerator=rules.multiplier.numerator,
        multiplier_denominator=rules.multiplier.denominator,
        completions_total=rules.completions,
        max_bonus_gold=rules.max_bonus_gold,
    )
