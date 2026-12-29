from uuid import UUID

from access.enums import AccessType
from core.exceptions import InvalidRequestException, PermissionDeniedException
from core.validators import validate_choice_param, validate_int_param
from entries.lookup import get_entity
from entries.models import Entry
from user.exceptions import UserNotFoundException
from user.models import CradleUser

from .enums import TeamRole
from .rules import leads_owning_team


def _paired(first: str, first_value: str | None, second: str, second_value: str | None) -> bool:
    if not first_value and not second_value:
        return False
    if not first_value or not second_value:
        raise InvalidRequestException(detail=f'Query parameters "{first}" and "{second}" go together.')
    return True


def filter_by_entity_access(teams, user: CradleUser, entity_raw: str | None, access_raw: str | None):
    """Keep the teams whose access to an entity is ``access``. Managers and its owning team's leads only."""
    if not _paired("entity", entity_raw, "access", access_raw):
        return teams
    access = validate_choice_param(access_raw, list(AccessType.values), param_name="access")
    entity_id = validate_int_param(entity_raw, param_name="entity")
    if user.is_manager:
        entity = get_entity(entity_id)
    else:
        entity = Entry.entities.select_related("team").filter(pk=entity_id).first()
        if entity is None or not leads_owning_team(user, entity):
            raise PermissionDeniedException(detail="You do not have permission to see this entity's team access.")
    return teams.by_entity_access(entity, access)


def filter_by_member_role(teams, user: CradleUser, member_raw: str | None, role_raw: str | None):
    """Keep the teams where a user's role is ``role`` (``none``: not a member). Admins only."""
    if not _paired("user", member_raw, "role", role_raw):
        return teams
    role = validate_choice_param(role_raw, ["none", *TeamRole.values], param_name="role")
    if not user.is_admin:
        raise PermissionDeniedException(detail="Only administrators can filter teams by another user's role.")
    try:
        member_id = UUID(str(member_raw).strip())
    except ValueError:
        raise InvalidRequestException(detail='Query parameter "user" must be a user ID.')
    if not CradleUser.objects.filter(pk=member_id).exists():
        raise UserNotFoundException(detail="That user could not be found.")
    return teams.by_member_role(member_id, role)
